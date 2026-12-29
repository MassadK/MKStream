#include "platform/video.h"

#include <SDL.h>

#include <algorithm>
#include <cstdio>
#include <cstdlib>
#include <chrono>
#include <cmath>
#include <cstring>
#include <deque>

#include "app/log.h"
#include "data/json.h"

#ifdef MKS_WEBOS
#include <libhelpers.h>

#include "platform/luna.h"
#endif

namespace platform {
namespace {
// Milliseconds on a steady clock. Not SDL_GetTicks64: the TV's own SDL2 is older than it, and a missing symbol makes
// the dynamic linker end the app on its first call, with no crash line.
uint64_t ticks_ms() {
  return static_cast<uint64_t>(std::chrono::duration_cast<std::chrono::milliseconds>(std::chrono::steady_clock::now().time_since_epoch()).count());
}
// How long a start waits for the last video's unload to be answered, and how long after the answer (the decoder is
// given back a little after LG's player answers).
[[maybe_unused]] constexpr uint64_t kUnloadWaitMs = 3000, kUnloadSettleMs = 300;
// LG's word for a soundtrack it has no decoder for. It then goes on with another one, so the video hasn't failed.
constexpr int64_t kSoundNotSupported = 200;
// Its words for a stream that stopped coming: "Media Not Found", "Network Error", and "Server sent bad data" from inside.
constexpr int64_t kStreamErrors[] = {202, 300, 61725};
// Unless nothing plays this long after it.
constexpr uint64_t kDoubtMs = 20'000;
// The answer to a seek is waited for no longer than this: LG's player may answer two at once.
constexpr uint64_t kSeekWaitMs = 5000;
// The log gets the player's own time this often.
constexpr uint64_t kTellTimeMs = 10'000;
// Whether a video that should begin at `start` does: it may begin a little before, where a whole picture is.
bool near_start(double at, int64_t start) {
  const double s = static_cast<double>(start);
  return at >= s / 2 && at > s - 15'000 && at < s + 15'000;
}
}  // namespace

#ifdef MKS_WEBOS
namespace {
// One luna call: its context (HContext must come first: the helper hands it back to the callback).
struct Call {
  HContext ctx{};
  Video* video = nullptr;
  const char* kind = "";
  unsigned gen = 0;  // the video's generation when asked
};

const char* reply_text(LSMessage* reply);

bool on_reply(LSHandle*, LSMessage* reply, void* data) {
  auto* call = static_cast<Call*>(data);
  if (!call || !call->video) return true;
  const char* text = reply_text(reply);
  // An answer for a video since stopped (Back while it loaded, a late event): logged, never acted on.
  if (call->gen != call->video->generation()) {
    logx::info(std::string("video: late ") + call->kind + " answer dropped");
    if (std::strcmp(call->kind, "unload") == 0) call->video->unload_answered();
    // A video closed before LG's player answered its load: it would play on unseen (TV check), so unloaded here.
    if (std::strcmp(call->kind, "load") == 0 && text) call->video->unload_late(text);
    return true;
  }
  call->video->on_message(call->kind, text ? text : "");
  return true;
}

const char* reply_text(LSMessage* reply) { return luna::reply_text(reply); }

int luna_call(const char* uri, const char* payload, HContext* ctx) { return luna::call(uri, payload, ctx); }

std::string app_id() {
  const char* env = std::getenv("APPID");
  return env && *env ? env : MKS_APP_ID;
}
}  // namespace

struct Video::Luna {
  // Loads and subscriptions are never reused or cleared: the TV's helper may still hand back their context after
  // an unregister. A few dozen bytes per video.
  std::deque<Call> loads, subscriptions;
  Call commands[32];  // one per call in flight (a context is handed back with its reply)
  unsigned next = 0;
};
#else
struct Video::Luna {};
#endif

Video::Video() : luna_(std::make_unique<Luna>()) {}

Video::~Video() { stop(); }

void Video::on_message(const char* kind, const std::string& text) {
  const auto doc = json::Doc::parse(text);
  const auto r = doc.root();
  if (std::strcmp(kind, "load") == 0) {
    logx::info("video load answer: " + text.substr(0, 300));
    const std::string id = r["mediaId"].str();
    if (id.empty()) {
      failed_ = true;
      std::lock_guard lock(mu_);
      state_ = "The TV's player refused the video: " + r["errorText"].str(text.substr(0, 120));
      return;
    }
    {
      std::lock_guard lock(mu_);
      media_id_ = id;
    }
#ifdef MKS_WEBOS
    Call& sub = luna_->subscriptions.emplace_back();
    sub.video = this;
    sub.kind = "event";
    sub.gen = gen_;
    sub.ctx.callback = on_reply;
    sub.ctx.multiple = 1;
    sub.ctx.pub = 1;
    const std::string p = "{\"mediaId\":" + json::quote(id) + "}";
    if (luna_call("luna://com.webos.media/subscribe", p.c_str(), &sub.ctx) != 0) logx::error("video: subscribe failed");
#endif
    play();
    if (muted_) set_muted(true);  // asked before the TV's player had the video
    return;
  }
  // Media server events: {"loadCompleted":…}, {"playing":…}, {"paused":…}, {"endOfStream":…}, {"error":…},
  // {"currentTime":…}, {"sourceInfo":…}, {"videoInfo":…}.
  if (r["currentTime"].valid()) {
    // Its unit isn't certain on every webOS: the first ones are
    // logged, and two of them some time apart say whether it counts milliseconds or seconds.
    // webOS 6 nests it: {"currentTime":{"currentTime":3761784}} (milliseconds, about every 200 ms).
    const auto t = r["currentTime"];
    const double v = t["currentTime"].valid() ? t["currentTime"].num(-1) : t.num(-1);
    const int64_t from = from_ms_;
    if (time_events_++ < 3) logx::info("video time: " + text.substr(0, 160));
    if (v < 0) return;
    if (playing_ && ticks_ms() - time_told_at_ > kTellTimeMs) {
      time_told_at_ = ticks_ms();
      logx::info("video time: " + std::to_string(static_cast<int64_t>(v)) + (from > 0 ? " from " + std::to_string(from) : "") + ", the app's clock " + std::to_string(position_ms_.load()));
    }
    // The player said it had found the start, but it is elsewhere: sought once more. Its unit may not be known yet.
    if (playing_ && start_unproven_.exchange(false) && !near_start(v, started_at_ - from) && !near_start(v * 1000, started_at_ - from)) {
      logx::info("video: not at its start, sought again");
      return seek(started_at_);
    }
    const uint64_t now = ticks_ms();
    if (time_scale_ == 0) {
      if (time_first_at_ == 0) {
        time_first_ = v;
        time_first_at_ = now;
      } else if (now - time_first_at_ >= 1500 && v != time_first_) {
        const double per_ms = (v - time_first_) / static_cast<double>(now - time_first_at_);
        if (per_ms > 0.4 && per_ms < 2.5) time_scale_ = 1;
        else if (per_ms * 1000 > 0.4 && per_ms * 1000 < 2.5) time_scale_ = 1000;
        if (time_scale_ != 0) logx::info(time_scale_ == 1 ? "video time counts milliseconds" : "video time counts seconds");
        // A jump between the two (the start sought once it plays, a seek) says nothing: measured again from here.
        // Kept from the first one, every later pair looked like a jump too and the unit was never known.
        else {
          time_first_ = v;
          time_first_at_ = now;
        }
      }
    }
    if (time_scale_ == 0) return;
    picture_known_ = true;
    if (seeks_out_ > 0 && now - seek_asked_at_ < kSeekWaitMs) return;
    clock_at(static_cast<int64_t>(v * time_scale_) + from);
    return;
  }
  // What the file holds and how the picture is shown are told whole: which soundtracks the TV found, and which HDR.
  logx::info("video event: " + text.substr(0, r["sourceInfo"].valid() || r["videoInfo"].valid() ? 3000 : 300));
  int64_t seek_to = -1;
  bool mute_again = false;
  {
    std::lock_guard lock(mu_);
    if (const auto range = r["bufferRange"]; range.valid()) {
      still_.begins(range["beginTime"].integer(), ticks_ms());
      still_.ahead(range["remainingTime"].integer(1), ticks_ms());
    }
    for (const char* what : {"playing", "paused", "seekDone", "bufferingStart", "bufferingEnd", "loadCompleted"})
      if (r[what].valid()) still_.stirred(ticks_ms());
    if (r["playing"].valid()) {
      playing_ = true;
      // It has the video, whether it said so or not: the start is sought below.
      if (!loaded_.exchange(true)) pending_seek_ = -1;
      doubt_at_ = 0;
      state_ = "Playing";
      if (!buffering_) clock_run(true);
      // The start once more when it first plays: LG's player can ignore a seek made at loadCompleted. Not when it
      // said it got there: a second seek empties what it had read, and the picture stays black for longer.
      if (!reseeked_) {
        reseeked_ = true;
        if (sought_) start_unproven_ = true;
        else if (how_ != How::Place && started_at_ > from_ms_) seek_to = started_at_.load();
        if (muted_) mute_again = true;
      }
    } else if (r["paused"].valid()) {
      playing_ = false;
      clock_run(false);
      state_ = "Paused";
    } else if (r["endOfStream"].valid()) {
      playing_ = false;
      clock_run(false);
      ended_ = true;
      state_ = "Ended";
    } else if (r["error"]["errorCode"].integer() == kSoundNotSupported) {
      if (!playing_) doubt_at_ = ticks_ms();
    } else if (r["error"].valid()) {
      // Paused, nobody waits for it.
      cut_off_ = (playing_ || !shown_) && std::ranges::find(kStreamErrors, r["error"]["errorCode"].integer()) != std::end(kStreamErrors);
      failed_ = true;
      // The time stands where the picture does: counted on, Plex would hear of a place nobody saw.
      playing_ = buffering_ = false;
      clock_run(false);
      state_ = "The TV's player stopped: " + r["error"]["errorText"].str(text.substr(0, 160));
    } else if (r["loadCompleted"].valid()) {
      state_ = "Starting…";
      // Where to begin: sought once the player has the video (asked earlier, LG's player ignores it).
      loaded_ = true;
      seek_to = pending_seek_.exchange(-1);
    } else if (r["seekDone"].valid()) {
      if (seeks_out_ > 0) --seeks_out_;
      if (!playing_ && pending_seek_ < 0) sought_ = true;
    } else if (r["bufferingStart"].valid()) {
      buffering_ = true;
      clock_run(false);
    } else if (r["bufferingEnd"].valid()) {
      buffering_ = false;
      if (playing_) clock_run(true);
    } else if (r["sourceInfo"].valid()) {
      // The clip's length (LG: milliseconds, at the top or in its first program). Kept only when it looks like
      // milliseconds of a real clip, so a length in seconds never cuts seeks to the first second.
      const auto si = r["sourceInfo"];
      double d = si["duration"].num(-1);
      if (d <= 0 && si["programInfo"].size() > 0) d = si["programInfo"].at(0)["duration"].num(-1);
      if (d >= 5000) duration_ms_ = static_cast<int64_t>(d) + from_ms_;
    } else if (r["videoInfo"].valid()) {
      picture_known_ = true;
      // Its size (a clip whose size wasn't known at start: the window's source rectangle follows it in pump()).
      const auto v = r["videoInfo"];
      const int w = static_cast<int>(v["width"].num(0)), h = static_cast<int>(v["height"].num(0));
      if (w > 0 && h > 0) {
        seen_w_ = w;
        seen_h_ = h;
      }
    }
  }
  if (seek_to >= 0) seek(seek_to);
  if (mute_again) set_muted(true);
}

bool Video::start(const std::string& url, int width, int height, int64_t start_ms, bool after_unload, How how, int64_t from_ms) {
  how_ = how;
  from_ms_ = from_ms;
  ++gen_;
  playing_ = ended_ = failed_ = buffering_ = shown_ = picture_known_ = reseeked_ = sought_ = start_unproven_ = loaded_ = cut_off_ = false;
  seeks_out_ = 0;
  time_scale_ = 0;
  duration_ms_ = 0;
  time_events_ = 0;
  time_first_at_ = 0;
  clock_since_ = 0;
  doubt_at_ = 0;
  active_ = true;
  position_ms_ = start_ms;
  started_at_ = start_ms;
  pending_seek_ = how == How::Both && start_ms > from_ms ? start_ms : -1;
  rate_ = 1;
  {
    std::lock_guard lock(mu_);
    state_ = "Loading…";
    still_.clear();
  }
  deferred_ = false;
#ifdef MKS_WEBOS
  if (after_unload && unloading_ && ticks_ms() - unload_asked_at_ < kUnloadWaitMs) {
    // The last video still holds the decoder: loaded from pump() once it's given back.
    deferred_ = true;
    later_ = {url, width, height, start_ms};
    logx::info("video: waiting for the last video to unload before loading");
    return true;
  }
#else
  (void)after_unload;
#endif
  return load(url, width, height, start_ms);
}

void Video::hold(int64_t start_ms) {
  stop();
  clock_at(start_ms);
}

void Video::unload_answered() {
  if (!unloading_) return;
  // The time first: pump() on the main thread reads unloading_ then this, so it never sees the decoder free with the
  // last answer's time (which would skip the moment's wait after it).
  const uint64_t at = ticks_ms();
  unload_answered_at_ = at;
  unloading_ = false;
  logx::info("video: unload answered after " + std::to_string(at - unload_asked_at_) + " ms");
}

bool Video::load(const std::string& url, int width, int height, int64_t start_ms) {
  deferred_ = false;
  unloading_ = false;
#ifdef MKS_WEBOS
  const char* wid = SDL_webOSCreateExportedWindow(SDL_WEBOS_EXPORED_WINDOW_TYPE_VIDEO);
  if (!wid || !*wid) {  // an empty id: the TV could not make one (seen when it was short of memory)
    failed_ = true;
    state_ = std::string("No video window: ") + SDL_GetError();
    logx::error(state_);
    return false;
  }
  window_id_ = wid;
  pic_x_ = pic_y_ = 0;
  pic_w_ = pic_h_ = 1;
  src_w_ = width > 0 ? width : 1920;
  src_h_ = height > 0 ? height : 1080;
  seen_w_ = seen_h_ = 0;
  place();
  const std::string payload = "{\"uri\":" + json::quote(url) + ",\"type\":\"media\",\"payload\":{\"option\":{\"appId\":" + json::quote(app_id()) +
                              ",\"windowId\":" + json::quote(window_id_) +
                              // Where to begin, as LG's mediaOption has it (the seek after loading is a second try).
                              (how_ != How::Seek && start_ms > from_ms_ ? ",\"transmission\":{\"playTime\":{\"start\":" + std::to_string(start_ms - from_ms_) + "}}" : std::string()) +
                              // Plex's stream is a playlist: the HLS pipeline, not a plain file download.
                              (url.find(".m3u8") != std::string::npos ? ",\"mediaTransportType\":\"HLS\"" : "") + "}}}";
  logx::info("video load: window " + window_id_ + ", app " + app_id());
  Call& load = luna_->loads.emplace_back();
  load.video = this;
  load.kind = "load";
  load.gen = gen_;
  load.ctx.callback = on_reply;
  load.ctx.pub = 1;
  if (luna_call("luna://com.webos.media/load", payload.c_str(), &load.ctx) != 0) {
    failed_ = true;
    state_ = luna::error().empty() ? "The TV's media service didn't answer" : luna::error();
    logx::error(state_);
    return false;
  }
  return true;
#else
  (void)url;
  (void)width;
  (void)height;
  (void)start_ms;
  if (std::getenv("MKS_VIDEO_FAIL")) {
    failed_ = true;
    state_ = "Video plays on the TV only";
    return false;
  }
  fake_ = true;
  playing_ = true;
  pending_seek_ = -1;
  loaded_ = true;
  fake_tick_ = ticks_ms();
  state_ = "Playing";
  return true;
#endif
}

void Video::unload_late(const std::string& answer) {
#ifdef MKS_WEBOS
  const auto doc = json::Doc::parse(answer);
  const std::string id = doc.root()["mediaId"].str();
  if (id.empty()) return;
  logx::info("video: unloading " + id + " (closed while it loaded)");
  Call& c = luna_->commands[luna_->next++ % 32];
  c = {};
  c.video = this;
  c.kind = "unload";
  c.gen = gen_ - 1;  // its answer is late too
  c.ctx.callback = on_reply;
  c.ctx.pub = 1;
  const std::string payload = "{\"mediaId\":" + json::quote(id) + "}";
  luna_call("luna://com.webos.media/unload", payload.c_str(), &c.ctx);
#else
  (void)answer;
#endif
}

void Video::call(const char* method, const std::string& extra) {
#ifdef MKS_WEBOS
  std::string id;
  {
    std::lock_guard lock(mu_);
    id = media_id_;
  }
  if (id.empty()) return;
  Call& c = luna_->commands[luna_->next++ % 32];
  c = {};
  c.video = this;
  c.kind = method;
  c.gen = gen_;
  c.ctx.callback = on_reply;
  c.ctx.pub = 1;
  const std::string payload = "{\"mediaId\":" + json::quote(id) + extra + "}";
  luna_call((std::string("luna://com.webos.media/") + method).c_str(), payload.c_str(), &c.ctx);
#else
  (void)method;
  (void)extra;
#endif
}

void Video::play() {
  ended_ = false;  // played again from its end (a preview's loop)
  if (fake_) playing_ = true;
  call("play", "");
}
void Video::pause() {
  if (fake_) playing_ = false;
  call("pause", "");
}
void Video::seek(int64_t ms) {
  start_unproven_ = false;  // moved since
  ended_ = false;
  ms = std::max<int64_t>(0, ms);
  clock_at(ms);
  // Its picture hasn't come yet: this is where it begins now.
  if (!shown_) started_at_ = ms;
  if (!loaded_) {
    // LG's player ignores a seek while it loads.
    pending_seek_ = ms;
    later_.start_ms = ms;
    return;
  }
  ++seeks_out_;
  seek_asked_at_ = ticks_ms();
  {
    // It has as long again to move: LG's player answers a little later.
    std::lock_guard lock(mu_);
    still_.stirred(ticks_ms());
  }
  call("seek", ",\"position\":" + std::to_string(std::max<int64_t>(0, ms - from_ms_)));
}
void Video::set_rate(float rate) {
  if (clock_since_ != 0) clock_run(true);
  rate_ = rate;
  char b[64];
  std::snprintf(b, sizeof b, ",\"playRate\":%.2f,\"audioOutput\":true", static_cast<double>(rate));
  call("setPlayRate", b);
}

void Video::stop() {
  deferred_ = false;  // a load still waiting for the decoder isn't made
  {
    std::lock_guard lock(mu_);
    if (!media_id_.empty()) {
      unloading_ = true;
      unload_asked_at_ = ticks_ms();
    }
  }
  call("unload", "");
  ++gen_;  // from here on, answers about this video are late
#ifdef MKS_WEBOS
  // Every subscription so far stops (kept in memory: see Luna).
  for (auto& sub : luna_->subscriptions)
    if (sub.ctx.multiple) {
      luna::unregister(&sub.ctx);
      sub.ctx.multiple = 0;
    }
  if (!window_id_.empty()) SDL_webOSDestroyExportedWindow(window_id_.c_str());
#endif
  window_id_.clear();
  box_ = placed_ = {};  // the next video (the player) fills the screen unless it asks for a box
  muted_ = false;
  // The stopped video's error or end doesn't carry over to the next one (TV check: a dead file's error was counted
  // against every way tried after it, while Plex's stream was being asked for).
  active_ = playing_ = buffering_ = failed_ = ended_ = shown_ = loaded_ = false;
  clock_since_ = 0;
  doubt_at_ = 0;
  fake_ = false;
  std::lock_guard lock(mu_);
  media_id_.clear();
  state_ = "Stopped";
}

uint64_t Video::still_ms() const {
  if (!playing_ || buffering_ || ended_ || failed_) return 0;
  std::lock_guard lock(mu_);
  return still_.lasts(ticks_ms());
}

void Video::clock_run(bool on) {
  // Folds the counted time into the position, then counts on from here (or stops).
  const uint64_t now = ticks_ms();
  if (clock_since_ != 0) position_ms_ = clock_base_ms_ + static_cast<int64_t>(static_cast<float>(now - clock_since_) * rate_);
  clock_base_ms_ = position_ms_.load();
  clock_since_ = on ? (now ? now : 1) : 0;
}

void Video::clock_at(int64_t ms) {
  // A known position: counted on from here if the clock runs.
  position_ms_ = ms;
  clock_base_ms_ = ms;
  if (clock_since_ != 0) {
    const uint64_t now = ticks_ms();
    clock_since_ = now ? now : 1;
  }
}

void Video::pump() {
  if (!fake_ && clock_since_ != 0) {
    position_ms_ = clock_base_ms_ + static_cast<int64_t>(static_cast<float>(ticks_ms() - clock_since_) * rate_);
    if (picture_known_ && position_ms_ > started_at_ + 500) shown_ = true;
  }
  if (fake_) {
    const uint64_t now = ticks_ms();
    if (playing_) {
      position_ms_ += static_cast<int64_t>(static_cast<float>(now - fake_tick_) * rate_);
      if (position_ms_ > started_at_ + 500) shown_ = true;
    }
    fake_tick_ = now;
  }
#ifdef MKS_WEBOS
  // The player told a size other than the one the window was made for: the source rectangle follows it.
  if (const int w = seen_w_, h = seen_h_; w > 0 && h > 0 && (w != src_w_ || h != src_h_) && !window_id_.empty()) {
    src_w_ = w;
    src_h_ = h;
    logx::info("video size " + std::to_string(w) + "x" + std::to_string(h));
    place();
  }
  if (!(box_ == placed_) && !window_id_.empty()) place();
  if (doubt_at_ != 0 && ticks_ms() - doubt_at_ > kDoubtMs) {
    doubt_at_ = 0;
    failed_ = true;
    std::lock_guard lock(mu_);
    state_ = "The TV can't play this video's sound.";
  }
  if (deferred_) {
    const uint64_t now = ticks_ms();
    const bool freed = !unloading_ && now - unload_answered_at_ >= kUnloadSettleMs;
    if (freed || now - unload_asked_at_ >= kUnloadWaitMs) {
      if (!freed) logx::info("video: no unload answer in " + std::to_string(kUnloadWaitMs) + " ms; loading anyway");
      const Deferred d = later_;
      load(d.url, d.width, d.height, d.start_ms);
    }
  }
#endif
}

void Video::set_box(Box box) {
  if (box.w <= 0 || box.h <= 0) box = {};
  box_ = box;
}

void Video::set_picture(Box picture, int frame_w, int frame_h) {
  if (frame_w <= 0 || frame_h <= 0 || picture.w <= 0 || picture.h <= 0) return;
  pic_x_ = static_cast<float>(picture.x) / static_cast<float>(frame_w);
  pic_y_ = static_cast<float>(picture.y) / static_cast<float>(frame_h);
  pic_w_ = std::min(1.f - pic_x_, static_cast<float>(picture.w) / static_cast<float>(frame_w));
  pic_h_ = std::min(1.f - pic_y_, static_cast<float>(picture.h) / static_cast<float>(frame_h));
  place();
}

void Video::place() {
  placed_ = box_;
#ifdef MKS_WEBOS
  if (window_id_.empty()) return;
  const Box b = box_.w > 0 ? box_ : Box{0, 0, 1920, 1080};
  // Cover (CSS object-fit: cover): the TV's player shows the whole source rectangle fitted inside the window it is
  // given, keeping its shape (a 16:9 preview in the hero's wider-than-tall box came out shrunk, with
  // dark bands above and below and the whole width showing). So the window is
  // made bigger than the box, with the picture's shape, centred on it: the box shows the picture's middle, and what
  // spills past the box is under the app's own opaque pixels (only the box is see-through, Renderer::punch). The
  // picture is the whole frame unless the file has black bars baked in (set_picture).
  SDL_Rect src{0, 0, src_w_, src_h_};
  SDL_Rect dst{b.x, b.y, b.w, b.h};
  if (box_.w > 0 && src_w_ > 0 && src_h_ > 0) {
    const int px = static_cast<int>(pic_x_ * static_cast<float>(src_w_)), py = static_cast<int>(pic_y_ * static_cast<float>(src_h_));
    const int pw = std::max(1, static_cast<int>(pic_w_ * static_cast<float>(src_w_))), ph = std::max(1, static_cast<int>(pic_h_ * static_cast<float>(src_h_)));
    src = {px, py, pw, ph};
    const double box_aspect = static_cast<double>(b.w) / b.h, vid_aspect = static_cast<double>(pw) / ph;
    if (vid_aspect > box_aspect) {
      dst.w = static_cast<int>(std::lround(b.h * vid_aspect));
      dst.x = b.x - (dst.w - b.w) / 2;
    } else {
      dst.h = static_cast<int>(std::lround(b.w / vid_aspect));
      dst.y = b.y - (dst.h - b.h) / 2;
    }
    // Kept on the screen where it fits (a box at the screen's edge): moved in, not cut, so its shape stays.
    if (dst.w <= 1920) dst.x = std::clamp(dst.x, 0, 1920 - dst.w);
    if (dst.h <= 1080) dst.y = std::clamp(dst.y, 0, 1080 - dst.h);
  }
  SDL_webOSSetExportedWindow(window_id_.c_str(), &src, &dst);
  logx::info("video placed " + std::to_string(dst.x) + "," + std::to_string(dst.y) + " " + std::to_string(dst.w) + "x" + std::to_string(dst.h) + " from " +
             std::to_string(src.x) + "," + std::to_string(src.y) + " " + std::to_string(src.w) + "x" + std::to_string(src.h));
#endif
}

void Video::set_muted(bool muted) {
  muted_ = muted;
  call("setVolume", std::string(",\"volume\":") + (muted ? "0" : "100"));
}

std::string Video::state() const {
  std::lock_guard lock(mu_);
  return state_;
}

}  // namespace platform
