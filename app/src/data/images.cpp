#include "data/images.h"

#include <turbojpeg.h>

#include <algorithm>

#include "app/log.h"
#include "data/http.h"
#include "data/picture_size.h"
#include "stb_image.h"

namespace data {
namespace {
// An ask not repeated for this many frames is dropped (the picture scrolled away).
constexpr uint64_t kStaleFrames = 3;
// A picture that failed is asked again after this many frames (~10 s).
constexpr uint64_t kRetryFrames = 600;
// Decoded pictures waiting for the main thread to upload them: past this, the fetchers wait (a fast scroll once
// piled up hundreds of them and the TV ran out of memory).
constexpr size_t kReadyBudget = 24u << 20;

std::vector<Scale> jpeg_scales() {
  int n = 0;
  const tjscalingfactor* f = tjGetScalingFactors(&n);
  std::vector<Scale> out;
  for (int i = 0; f && i < n; ++i) out.push_back({f[i].num, f[i].denom});
  return out;
}
}  // namespace

Images::Images(std::string host, uint16_t port, int threads, size_t texture_budget, size_t jpeg_budget)
    : host_(std::move(host)), port_(port), texture_budget_(texture_budget), jpeg_budget_(jpeg_budget) {
  for (int i = 0; i < threads; ++i) threads_.emplace_back([this] { work(); });
}

Images::~Images() {
  {
    std::lock_guard lock(mu_);
    stop_ = true;
  }
  cv_.notify_all();
  for (auto& t : threads_) t.join();
  for (auto& [path, e] : textures_) gfx::free_texture(e.tex);
}

const gfx::Texture* Images::get(const std::string& path, int priority) {
  if (path.empty()) return nullptr;  // no picture to ask for (a card without one)
  const uint64_t now = frame_.load();
  if (const auto it = textures_.find(path); it != textures_.end()) {
    it->second.used = now;
    return &it->second.tex;
  }
  if (const auto f = failed_.find(path); f != failed_.end()) {
    // Each retry waits twice as long. It counts as failed meanwhile (the screens' fallbacks stay put).
    if (f->second.gone || now - f->second.frame < (kRetryFrames << std::min(f->second.count - 1, 6))) return nullptr;
    f->second.frame = now;  // asked once now; a new failure counts it again
  }
  {
    std::lock_guard lock(mu_);
    if (working_.count(path)) return nullptr;
    auto [it, fresh] = pending_.try_emplace(path);
    Job& j = it->second;
    if (fresh) {
      j.path = path;
      j.asked = Clock::now();
    }
    j.priority = priority;
    j.frame = now;
    j.warm = false;  // a warm ask turns into a real one
  }
  cv_.notify_one();
  return nullptr;
}

void Images::warm(const std::string& path, int priority) {
  if (path.empty() || textures_.count(path) || failed_.count(path)) return;
  const uint64_t now = frame_.load();
  {
    std::lock_guard lock(mu_);
    if (working_.count(path) || jpegs_.count(path)) return;
    auto [it, fresh] = pending_.try_emplace(path);
    Job& j = it->second;
    j.frame = now;
    if (!fresh) return;  // already asked (for real or to warm): keep that ask as it is
    j.path = path;
    j.asked = Clock::now();
    j.priority = priority;
    j.warm = true;
  }
  cv_.notify_one();
}

bool Images::take_job(Job& out) {
  // Under the lock: the freshest, most wanted job; stale ones are dropped.
  const uint64_t now = frame_.load();
  auto best = pending_.end();
  for (auto it = pending_.begin(); it != pending_.end();) {
    if (now > it->second.frame + kStaleFrames) {
      it = pending_.erase(it);
      continue;
    }
    if (best == pending_.end() || it->second.priority < best->second.priority) best = it;
    ++it;
  }
  if (best == pending_.end()) return false;
  out = std::move(best->second);
  pending_.erase(best);
  working_[out.path] = 1;
  return true;
}

void Images::work() {
  http::Client client(host_, port_, 10'000);
  tjhandle tj = tjInitDecompress();
  const std::vector<Scale> scales = jpeg_scales();
  for (;;) {
    Job job;
    {
      std::unique_lock lock(mu_);
      cv_.wait(lock, [&] { return stop_ || (!pending_.empty() && ready_bytes_ < kReadyBudget); });
      if (stop_) break;
      if (!take_job(job)) continue;
    }
    if (job.warm) {
      // Download only: the bytes go into the kept JPEGs (keep_jpeg) for the get() that comes later.
      bool have = false;
      {
        std::lock_guard lock(mu_);
        have = jpegs_.count(job.path) > 0;
      }
      if (!have)
        if (auto r = client.get(job.path); r.ok()) keep_jpeg(job.path, std::make_shared<const std::string>(std::move(r.body)));
      std::lock_guard lock(mu_);
      working_.erase(job.path);
      continue;
    }
    std::shared_ptr<const std::string> kept = cached_jpeg(job.path);
    std::string why;
    bool gone = false;
    if (!kept) {
      auto r = client.get(job.path);
      if (r.ok()) {
        kept = std::make_shared<const std::string>(std::move(r.body));
        keep_jpeg(job.path, kept);
      } else {
        why = r.status ? "the PC answered " + std::to_string(r.status) : r.error;
        gone = r.status == 404;
      }
    }
    static const std::string kNone;
    const std::string& bytes = kept ? *kept : kNone;
    Ready done;
    done.path = job.path;
    done.asked = job.asked;
    if (!bytes.empty()) {
      const auto* src = reinterpret_cast<const unsigned char*>(bytes.data());
      int w = 0, h = 0, sub = 0, space = 0, want_w = 0, want_h = 0;
      asked_size(job.path, want_w, want_h);
      if (tjDecompressHeader3(tj, src, static_cast<unsigned long>(bytes.size()), &w, &h, &sub, &space) == 0) {
        // Too big (the PC sent it whole): JPEG decodes straight to a half, quarter or eighth.
        const Scale sc = pick_scale(w, h, want_w, want_h, scales);
        w = (w * sc.num + sc.denom - 1) / sc.denom;
        h = (h * sc.num + sc.denom - 1) / sc.denom;
        done.rgb.resize(static_cast<size_t>(w) * static_cast<size_t>(h) * 3);
        if (tjDecompress2(tj, src, static_cast<unsigned long>(bytes.size()), done.rgb.data(), w, 0, h, TJPF_RGB, TJFLAG_FASTDCT) == 0) {
          done.w = w;
          done.h = h;
        } else {
          why = std::string("couldn't decode: ") + tjGetErrorStr2(tj);
        }
      } else {
        // Not a JPEG (Plex sometimes keeps a PNG): stb reads it, keeping
        // the alpha when the picture has one.
        int n = 0, comp = 0;
        stbi_info_from_memory(src, static_cast<int>(bytes.size()), &w, &h, &comp);
        done.channels = comp == 2 || comp == 4 ? 4 : 3;
        if (stbi_uc* px = stbi_load_from_memory(src, static_cast<int>(bytes.size()), &w, &h, &n, done.channels)) {
          done.rgb.assign(px, px + static_cast<size_t>(w) * static_cast<size_t>(h) * static_cast<size_t>(done.channels));
          done.w = w;
          done.h = h;
          stbi_image_free(px);
        } else {
          why = "not a picture";
        }
      }
    }
    if (done.w > 0) {
      int want_w = 0, want_h = 0;
      asked_size(job.path, want_w, want_h);
      const int was_w = done.w, was_h = done.h;
      if (shrink_rgb(done.rgb, done.w, done.h, want_w, want_h, 2048, done.channels))
        logx::info("picture came " + std::to_string(was_w) + "x" + std::to_string(was_h) + ", kept at " + std::to_string(done.w) + "x" + std::to_string(done.h) + ": " + job.path);
    }
    // Bytes that didn't decode (an error page, a cut-off download) leave the kept JPEGs: a retry would only read
    // them again and fail the same way, for as long as they stayed kept.
    if (done.w == 0 && !bytes.empty()) forget_jpeg(job.path);
    done.gone = gone && done.w == 0;
    if (done.gone) logx::info("no such picture on the PC: " + job.path);
    else if (done.w == 0) logx::error("picture failed (" + why + "): " + job.path);
    std::lock_guard lock(mu_);
    // Still "working" until the main thread has uploaded it (pump), so it isn't asked for twice meanwhile.
    ready_bytes_ += done.rgb.size();
    ready_.push_back(std::move(done));
  }
  tjDestroy(tj);
}

void Images::keep_jpeg(const std::string& path, std::shared_ptr<const std::string> bytes) {
  std::lock_guard lock(mu_);
  if (jpegs_.count(path)) return;
  jpeg_order_.push_front(path);
  jpeg_total_ += bytes->size();
  jpegs_[path] = {std::move(bytes), jpeg_order_.begin()};
  while (jpeg_total_ > jpeg_budget_ && !jpeg_order_.empty()) {
    const std::string old = jpeg_order_.back();
    jpeg_order_.pop_back();
    jpeg_total_ -= jpegs_[old].first->size();
    jpegs_.erase(old);
  }
}

void Images::forget_jpeg(const std::string& path) {
  std::lock_guard lock(mu_);
  const auto it = jpegs_.find(path);
  if (it == jpegs_.end()) return;
  jpeg_total_ -= it->second.first->size();
  jpeg_order_.erase(it->second.second);
  jpegs_.erase(it);
}

std::shared_ptr<const std::string> Images::cached_jpeg(const std::string& path) {
  std::lock_guard lock(mu_);
  const auto it = jpegs_.find(path);
  if (it == jpegs_.end()) return nullptr;
  jpeg_order_.splice(jpeg_order_.begin(), jpeg_order_, it->second.second);
  return it->second.first;
}

std::vector<float> Images::pump(float budget_ms) {
  std::vector<float> times;
  const auto start = Clock::now();
  for (;;) {
    Ready r;
    {
      std::lock_guard lock(mu_);
      if (ready_.empty()) break;
      r = std::move(ready_.front());
      ready_.pop_front();
      ready_bytes_ -= r.rgb.size();
      working_.erase(r.path);
    }
    cv_.notify_all();
    if (r.w == 0) {
      auto& f = failed_[r.path];
      f.frame = frame_.load();
      ++f.count;
      f.gone = r.gone;
      continue;
    }
    failed_.erase(r.path);
    if (textures_.count(r.path)) continue;  // never two textures for one picture (the old one would leak)
    Entry e;
    e.tex = gfx::make_texture(r.rgb.data(), r.w, r.h, r.channels);
    e.used = frame_.load();
    texture_total_ += e.tex.bytes;
    textures_[r.path] = e;
    const auto now = Clock::now();
    times.push_back(std::chrono::duration<float, std::milli>(now - r.asked).count());
    if (std::chrono::duration<float, std::milli>(now - start).count() > budget_ms) break;
  }
  if (texture_total_ > texture_budget_) evict();
  return times;
}

void Images::evict() {
  std::vector<std::pair<uint64_t, std::string>> byAge;
  byAge.reserve(textures_.size());
  for (const auto& [path, e] : textures_) byAge.emplace_back(e.used, path);
  std::sort(byAge.begin(), byAge.end());
  const uint64_t now = frame_.load();
  for (const auto& [used, path] : byAge) {
    if (texture_total_ <= texture_budget_ * 9 / 10 || used + 2 >= now) break;
    auto it = textures_.find(path);
    texture_total_ -= it->second.tex.bytes;
    gfx::free_texture(it->second.tex);
    textures_.erase(it);
  }
}

ImageStats Images::stats() const {
  ImageStats s;
  s.textures = textures_.size();
  s.texture_bytes = texture_total_;
  std::lock_guard lock(mu_);
  s.queued = pending_.size();
  s.decoding = working_.size();
  s.jpeg_bytes = jpeg_total_;
  return s;
}

}  // namespace data
