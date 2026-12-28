#include "ui/movies.h"

#include <algorithm>
#include <cmath>

#include "gfx/texture.h"

namespace ui {

using namespace theme;

namespace {
constexpr float kSettleMs = 160, kFadeMs = 260;
constexpr float kArtW = 1440, kArtH = 810;
constexpr float kDot = 6, kDotGap = 14;
constexpr float kArrow = 40;

uint8_t share(float of) { return static_cast<uint8_t>(std::clamp(of, 0.f, 1.f) * 255.f); }
}  // namespace

void Backdrop::draw(Ctx& c, float strength) {
  const bool whole = height_ >= kScreenH;
  const Rect r = whole ? Rect{0, 0, kScreenW, kScreenH} : Rect{kScreenW - kArtW, 0, kArtW, height_};
  const auto art_path = [&](const std::string& art) { return whole ? data::sized(art, r.w, r.h) : data::sized(art, kArtW, kArtH); };
  if (want_ != waiting_) {
    waiting_ = want_;
    since_ = c.now_ms;
  }
  if (waiting_ != now_ && (c.now_ms - since_ > kSettleMs || now_.empty())) {
    const std::string path = art_path(waiting_);
    if (path.empty() || c.images.get(path, 0) || c.images.failed(path)) {
      before_ = now_;
      now_ = waiting_;
      faded_at_ = c.now_ms;
    }
  }
  const float in = std::min(1.f, (c.now_ms - faded_at_) / kFadeMs);
  const auto lay = [&](const std::string& art, float alpha) {
    const std::string path = art_path(art);
    if (path.empty() || c.images.failed(path)) return;
    if (const auto* t = c.images.get(path, 0)) c.r.image(r, *t, gfx::cover_uv(t->w, t->h, r.w, r.h), 0, kWhite.with_alpha(share(alpha)));
  };
  // The old one goes out under the new one, so there is no dip between them.
  if (in < 1) lay(before_, now_.empty() ? 1 - in : 1);
  lay(now_, in);
  const Color bg = kBackground;
  if (strength < 1) c.r.rect(r, bg.with_alpha(share(1 - strength)));
  if (whole) {
    c.r.gradient(r, Dir::Right, {{0, bg.with_alpha(236)}, {0.34f, bg.with_alpha(170)}, {0.68f, bg.with_alpha(0)}});
    c.r.gradient(r, Dir::Down, {{0.45f, bg.with_alpha(0)}, {1, bg.with_alpha(225)}});
    return;
  }
  c.r.gradient(r, Dir::Right, {{0, bg}, {0.24f, bg.with_alpha(184)}, {0.58f, bg.with_alpha(0)}});
  c.r.gradient({r.x, r.y, r.w, r.h + 1}, Dir::Down, {{0.38f, bg.with_alpha(0)}, {0.72f, bg.with_alpha(191)}, {0.92f, bg}, {1, bg}});
}

void movie_title(Ctx& c, const data::MovieCard& m, const Rect& box, float size) {
  const std::string logo = data::sized(m.logo, box.w, box.h);
  if (!logo.empty() && !c.images.failed(logo)) {
    if (const auto* t = c.images.get(logo, 1)) {
      const float s = std::min(box.w / static_cast<float>(t->w), box.h / static_cast<float>(t->h));
      const float w = static_cast<float>(t->w) * s, h = static_cast<float>(t->h) * s;
      c.r.image({box.x, box.y + (box.h - h) / 2, w, h}, *t, {0, 0, 1, 1});
    }
    return;
  }
  gfx::TextStyle st{Font::SemiBold, size, kWhite};
  if (c.text.measure(st, m.title) > box.w) st.size = size * 0.76f;
  if (c.text.measure(st, m.title) <= box.w) {
    c.text.draw(c.r, st, box.x - 3, box.y + (box.h - c.text.line_box(st)) / 2, m.title);
    return;
  }
  st.size = size * 0.62f;
  st.line_height = st.size * 1.16f;
  const auto lines = c.text.wrap(st, box.w, m.title);
  const size_t n = std::min<size_t>(lines.size(), std::max<size_t>(1, static_cast<size_t>(box.h / st.line_height)));
  float y = box.y + (box.h - st.line_height * static_cast<float>(n)) / 2;
  for (size_t i = 0; i < n; ++i, y += st.line_height) c.text.draw(c.r, st, box.x - 2, y, i + 1 == n && lines.size() > n ? lines[i] + "…" : lines[i], box.w);
}

float rating(Ctx& c, const data::MovieCard& m, float x, float y, float size) {
  const float h = std::round(size * 0.94f), line = std::round(size * 1.5f);
  c.icons.draw(c.r, "imdb", {x, y + std::round((line - h) / 2), h * 2, h}, kWhite);
  const float after = x + h * 2 + std::round(size * 0.4f);
  return after - x + c.text.draw(c.r, {Font::Medium, size, kWhite, line}, after, y, m.rating);
}

void movie_facts(Ctx& c, const data::MovieCard& m, float x, float y) {
  const float left = x;
  const gfx::TextStyle fact{Font::Regular, 25, kSoft, 38};
  const auto dot = [&] {
    if (x > left) {
      c.r.rect({x + kDotGap, y + 16, kDot, kDot}, hex(0x70777b), kDot / 2);
      x += 2 * kDotGap + kDot;
    }
  };
  for (const auto& f : m.facts) {
    dot();
    x += c.text.draw(c.r, fact, x, y, f);
  }
  if (m.rating.empty()) return;
  dot();
  rating(c, m, x, y, 25);
}

float paragraph(Ctx& c, const std::string& text, float x, float y, float w, size_t most_lines) {
  const gfx::TextStyle body{Font::Regular, 26, kWhite, 39};
  const auto lines = c.text.wrap(body, w, text);
  for (size_t i = 0; i < lines.size() && i < most_lines; ++i, y += body.line_height) {
    const bool cut = i + 1 == most_lines && lines.size() > most_lines;
    c.text.draw(c.r, body, x, y, cut ? lines[i] + "…" : lines[i]);
  }
  return y;
}

void movie_head(Ctx& c, const data::MovieCard& m, size_t most_lines) {
  movie_title(c, m, {kContentX, 66, 900, 130}, 84);
  movie_facts(c, m, kContentX, 212);
  paragraph(c, m.about, kContentX, 258, 780, most_lines);
}

void picture(Ctx& c, const std::string& path, const Rect& r, float radius, int priority) {
  const auto* t = path.empty() || c.images.failed(path) ? nullptr : c.images.get(path, priority);
  if (t) c.r.image(r, *t, gfx::cover_uv(t->w, t->h, r.w, r.h), radius);
  else c.r.rect(r, kPanel, radius);
  c.r.ring(r, kWhite.with_alpha(26), radius, 2);
}

void marks(Ctx& c, const Rect& r, bool watched, float progress, float radius) {
  if (watched) {
    const Rect k{r.x + r.w - 41, r.y + 11, 30, 30};
    c.r.rect(k, kBackground.with_alpha(209), 15);
    c.icons.draw(c.r, "check", {k.x + 6, k.y + 6, 18, 18}, kWhite);
  }
  if (progress > 0) {
    // Dark behind it, or it is lost over a poster's lettering.
    const Color none = kBackground.with_alpha(0), dark = kBackground.with_alpha(235);
    c.r.rect4({r.x, r.y + r.h - 80, r.w, 80}, {none, none, dark, dark}, radius);
    const Rect bar{r.x + 14, r.y + r.h - 21, r.w - 28, 7};
    c.r.rect(bar, hex(0x5a6165, 230), 3.5f);
    c.r.rect({bar.x, bar.y, std::max(7.f, bar.w * progress), 7}, kWhite, 3.5f);
  }
}

void poster(Ctx& c, const data::MovieCard& m, const Rect& r, bool on, int priority) {
  const float radius = r.w < 180 ? 16.f : 20.f;
  const std::string path = data::sized(m.poster, r.w, r.h);
  picture(c, path, r, radius, priority);
  if (path.empty() || c.images.failed(path)) {
    const gfx::TextStyle st{Font::SemiBold, 22, kSoft, 29};
    const auto lines = c.text.wrap(st, r.w - 28, m.title);
    const size_t n = std::min<size_t>(lines.size(), 5);
    float y = r.y + (r.h - 29 * static_cast<float>(n)) / 2;
    for (size_t i = 0; i < n; ++i, y += 29) c.text.draw(c.r, st, r.x + (r.w - std::min(r.w - 20, c.text.measure(st, lines[i]))) / 2, y, lines[i], r.w - 20);
  }
  marks(c, r, m.watched, m.progress, radius);
  if (on) focus_ring(c, r, radius);
}

void caption(Ctx& c, const data::MovieCard& m, const Rect& p, bool on) {
  float x = p.x + 4;
  const float y = p.y + p.h + (on ? 17.f : 12.f);
  c.text.draw(c.r, {Font::Medium, 21, kWhite, 31}, x, y, m.title, p.w + 12);
  const gfx::TextStyle st{Font::Regular, 22, kMuted, 31};
  if (!m.note.empty()) {
    c.text.draw(c.r, st, x, y + 31, m.note, p.w + 12);
    return;
  }
  if (!m.year.empty()) x += c.text.draw(c.r, st, x, y + 31, m.year);
  if (m.rating.empty()) return;
  if (!m.year.empty()) {
    c.r.rect({x + 9, y + 31 + 13, 5, 5}, hex(0x70777b), 2.5f);
    x += 23;
  }
  rating(c, m, x, y + 31, 21);
}

Strip poster_strip(float aspect) {
  Strip s;
  s.shown = 7;
  s.gap = 24;
  s.x = kContentX;
  s.w = (kContentW - 6 * s.gap) / 7;
  s.h = std::round(s.w * aspect);
  return s;
}

void poster_row(Ctx& c, const std::vector<data::MovieCard>& items, const Strip& strip, float y, bool focused, int priority) {
  size_t from = 0, to = 0;
  strip.visible(from, to);
  // Room for the frame around the selected one, and never a slice of the next poster.
  c.r.push_clip({strip.x - 12, y - 12, strip.right() - strip.x + 24, strip.h + 100});
  for (size_t i = from; i < to && i < items.size(); ++i) {
    const Rect r = strip.rect(i, y);
    const bool on = focused && i == strip.focus();
    poster(c, items[i], r, on, priority);
    caption(c, items[i], r, on);
  }
  c.r.pop_clip();
  // The next ones, so moving on finds them ready.
  for (size_t i = to; i < std::min(items.size(), to + strip.shown); ++i) c.images.warm(data::sized(items[i].poster, strip.w, strip.h), priority + 50);
}

void strip_arrows(Ctx& c, const Strip& s, float y) {
  const float ay = y + (s.h - kArrow) / 2;
  if (s.more(-1)) c.icons.draw(c.r, "left", {s.x - 12 - kArrow, ay, kArrow, kArrow}, kMuted);
  if (s.more(1)) c.icons.draw(c.r, "right", {s.right() + 6, ay, kArrow, kArrow}, kMuted);
}

int strip_arrow_at(const Strip& s, float y, float px, float py) {
  if (py < y || py >= y + s.h) return 0;
  if (s.more(-1) && px >= s.x - 48 - kArrow / 2 && px < s.x) return -1;
  return s.more(1) && px >= s.right() ? 1 : 0;
}

}  // namespace ui
