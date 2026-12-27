#include "features/movie.h"

#include <algorithm>
#include <ctime>
#include <utility>

#include "app/request.h"
#include "features/library.h"
#include "features/movie_details.h"
#include "features/player.h"
#include "theme/text_util.h"

namespace features {

using namespace theme;
using platform::Action;

namespace {
constexpr float kView = 1080;  // how far down the second view is
constexpr float kButtonsY = 398, kSimilarY = 648;
constexpr float kFace = 188;
constexpr float kFileX = 1300;

ui::Strip strip(size_t shown, float w, float h, float gap) {
  ui::Strip s;
  s.x = kContentX;
  s.shown = shown;
  s.w = w;
  s.h = h;
  s.gap = gap;
  return s;
}

// "Tomas Reed, Hana Okoye"
std::string listed(const std::vector<std::string>& names, size_t max) {
  std::string out;
  for (size_t i = 0; i < names.size() && i < max; ++i) out += (i ? ", " : "") + names[i];
  return out;
}

std::string initials(const std::string& name) {
  std::string out;
  bool start = true;
  for (size_t i = 0; i < name.size();) {
    const size_t at = i;
    const uint32_t cp = text::next_codepoint(name, i);
    if (start && cp != ' ') out += name.substr(at, i - at);
    start = cp == ' ';
  }
  return out.size() > 8 ? out.substr(0, 1) : out;
}
}  // namespace

MovieScreen::MovieScreen(app::Services& svc, data::MovieCard card) : svc_(svc) {
  page_.card = std::move(card);
  strips_[kSimilar] = ui::poster_strip(1.45f);
  strips_[kCast] = strip(7, kFace, kFace, (kContentW - 7 * kFace) / 6);
  strips_[kExtras] = strip(4, 248, 140, 20);
  strips_[kCollection] = strip(4, 412, 120, 16);
  scroll_.set_limits(0, kView);
  load();
}

void MovieScreen::load() {
  loading_ = true;
  app::request<data::MoviePage>(svc_, alive_, {"/api/movies/" + page_.card.id, "", true}, data::read_movie_page, [this](data::MoviePage fresh, const std::string& problem) {
    loading_ = false;
    problem_ = problem;
    if (!problem.empty()) return;
    page_ = std::move(fresh);
    loaded_ = true;
    // Beside the file's facts only two of the collection fit.
    strips_[kCollection].shown = page_.extras.empty() ? 2 : 4;
    strips_[kSimilar].set_count(page_.similar.size());
    strips_[kCast].set_count(page_.cast.size());
    strips_[kExtras].set_count(page_.extras.size());
    strips_[kCollection].set_count(page_.collection.items.size());
    if (!has(part_)) go_to(kButtons);
  });
}

bool MovieScreen::has(Part p) const { return p == kButtons || (p < kParts && strips_[p].count() > 0); }

float MovieScreen::part_y(Part p) const {
  constexpr float kAt[] = {kButtonsY, kSimilarY, kView + 232, kView + 596, kView + 896};
  float y = kAt[p];
  if (p == kCollection && page_.extras.empty()) y = kView + 596;
  return y - scroll_.value();
}

void MovieScreen::go_to(Part p) {
  part_ = p;
  scroll_.to(p >= kCast ? kView : 0);
}

void MovieScreen::play(const std::string& extra, bool from_start) {
  if (starting_) return;
  starting_ = true;
  app::request<data::VideoItem>(svc_, alive_, {"/api/movies/" + page_.card.id + "/play" + (extra.empty() ? "" : "?extra=" + extra)}, data::read_video_item,
                                [this, from_start](data::VideoItem v, const std::string& problem) {
                                  starting_ = false;
                                  note_ = problem;
                                  const int64_t at = from_start ? 0 : v.resume_ms;
                                  if (problem.empty()) video_ = {std::move(v), at};
                                });
}

app::Outcome MovieScreen::poll() {
  app::Outcome out;
  out.note = std::exchange(note_, "");
  if (video_) {
    auto [item, at] = *std::exchange(video_, std::nullopt);
    out.open = std::make_unique<PlayerScreen>(svc_, std::move(item), at);
  }
  return out;
}

void MovieScreen::update(ui::Ctx& c) {
  scroll_.update(c.dt_ms, 60);
  for (auto& s : strips_) s.update(c.dt_ms);
  backdrop_.show(page_.card.art);
}

void MovieScreen::draw(ui::Ctx& c) {
  const float down = scroll_.value() / kView;
  backdrop_.draw(c, 810, 1 - 0.62f * down);
  ui::clock(c, kContentRight, 36, 25);
  if (down < 1) draw_top(c);
  if (down > 0) draw_below(c);
}

void MovieScreen::draw_top(ui::Ctx& c) {
  const float up = scroll_.value();
  // The head stands still and leaves at once when the page goes down; everything else moves with it.
  if (up < 200) ui::movie_head(c, page_.card);
  if (!problem_.empty()) {
    c.text.draw(c.r, {Font::Regular, 27, kMuted}, kContentX, kButtonsY + 10 - up, problem_ + " Press OK to try again.", kContentW);
    return;
  }
  if (!loaded_) return;
  buttons_.clear();
  float x = kContentX;
  const auto add = [&](Btn id, const char* icon, const char* label) {
    const bool on = part_ == kButtons && button_ == buttons_.size();
    const ui::Rect r = ui::button(c, x, kButtonsY - up, icon, label, on);
    buttons_.push_back({id, r});
    x += r.w + (on ? 24.f : 16.f);
  };
  const bool resume = page_.resume_ms > 0;
  add(Btn::Play, "play", resume ? "Resume" : page_.card.watched ? "Play again" : "Play");
  if (resume) add(Btn::Restart, "", "From the start");
  if (!page_.trailer.empty()) add(Btn::Trailer, "", "Trailer");
  add(Btn::Info, "info", "");
  if (button_ < buttons_.size() && buttons_[button_].id == Btn::Info && part_ == kButtons)
    c.text.draw(c.r, {Font::Regular, 24, kSoft, 66}, x + 6, kButtonsY - up, "Details, watched, Fix match");

  float y = 488 - up;
  if (resume && page_.duration_ms > 0) {
    const float share = std::clamp(static_cast<float>(page_.resume_ms) / static_cast<float>(page_.duration_ms), 0.f, 1.f);
    c.r.rect({kContentX, y + 15, 360, 7}, kWhite.with_alpha(77), 3.5f);
    c.r.rect({kContentX, y + 15, 360 * share, 7}, kWhite, 3.5f);
    const int64_t left = page_.duration_ms - page_.resume_ms;
    const std::time_t ends = std::time(nullptr) + static_cast<std::time_t>(left / 1000);
    std::tm lt{};
    localtime_r(&ends, &lt);
    c.text.draw(c.r, {Font::Regular, 24, kSoft, 36}, kContentX + 380, y, text::length_text(left) + " left, ends at " + text::clock_text(lt.tm_hour, lt.tm_min));
    y += 42;
  }
  std::vector<std::string> cast;
  for (const auto& p : page_.cast)
    if (!p.id.starts_with("director")) cast.push_back(p.name);
  const gfx::TextStyle quiet{Font::Regular, 24, kMuted, 36}, clear{Font::Regular, 24, kWhite, 36};
  float tx = kContentX;
  if (!page_.directors.empty()) {
    tx += c.text.draw(c.r, quiet, tx, y, "Directed by ");
    tx += c.text.draw(c.r, clear, tx, y, listed(page_.directors, 2));
  }
  if (!cast.empty()) {
    tx += c.text.draw(c.r, quiet, tx, y, page_.directors.empty() ? "With " : ", with ");
    c.text.draw(c.r, clear, tx, y, listed(cast, 3), 1300 - tx);
  }
  if (!has(kSimilar)) return;
  const auto& s = strips_[kSimilar];
  ui::heading(c, kContentX, kSimilarY - 60 - up, "More like this", std::to_string(s.count()) + (s.count() == 1 ? " movie" : " movies"));
  ui::poster_row(c, page_.similar, s, part_y(kSimilar), part_ == kSimilar, 2);
  ui::strip_arrows(c, s, part_y(kSimilar));
}

void MovieScreen::draw_below(ui::Ctx& c) {
  const float top = kView - scroll_.value();
  ui::movie_title(c, page_.card, {kContentX, top + 66, 760, 76}, 56);

  if (has(kCast)) {
    const auto& s = strips_[kCast];
    const float y = part_y(kCast);
    ui::heading(c, kContentX, y - 62, "Cast and crew", std::to_string(s.count()));
    size_t from = 0, to = 0;
    s.visible(from, to);
    c.r.push_clip({kContentX - 32, y - 12, kContentW + 64, 330});
    for (size_t i = from; i < to; ++i) {
      const ui::Rect r = s.rect(i, y);
      const auto& p = page_.cast[i];
      const bool on = part_ == kCast && s.focus() == i;
      const std::string pic = data::sized(p.picture, kFace, kFace);
      ui::picture(c, pic, r, kFace / 2, 2);
      if (pic.empty() || c.images.failed(pic)) c.text.draw_centered(c.r, {Font::Medium, 56, kMuted, r.h}, r.x + r.w / 2, r.y, initials(p.name));
      if (on) ui::focus_ring(c, r, kFace / 2);
      const float ty = r.y + r.h + (on ? 18.f : 14.f), room = kFace + s.gap - 12;
      const gfx::TextStyle name{Font::Medium, 25, kWhite, 37}, role{Font::Regular, 23, kMuted, 35};
      const float nw = std::min(room, c.text.measure(name, p.name)), rw = std::min(room, c.text.measure(role, p.role));
      c.text.draw(c.r, name, r.x + (r.w - nw) / 2, ty, p.name, room);
      c.text.draw(c.r, role, r.x + (r.w - rw) / 2, ty + 37, p.role, room);
    }
    c.r.pop_clip();
    ui::strip_arrows(c, s, y);
  }

  if (has(kExtras)) {
    const auto& s = strips_[kExtras];
    const float y = part_y(kExtras);
    ui::heading(c, kContentX, y - 62, "Trailers and extras", std::to_string(s.count()));
    size_t from = 0, to = 0;
    s.visible(from, to);
    c.r.push_clip({kContentX - 12, y - 12, s.right() - kContentX + 24, 230});
    for (size_t i = from; i < to; ++i) {
      const ui::Rect r = s.rect(i, y);
      const auto& e = page_.extras[i];
      const bool on = part_ == kExtras && s.focus() == i;
      ui::picture(c, data::sized(e.picture, r.w, r.h), r, 20, 2);
      if (on) ui::focus_ring(c, r, 20);
      const float ty = r.y + r.h + (on ? 18.f : 14.f);
      const gfx::TextStyle len{Font::Regular, 22, kMuted, 33};
      const float lw = c.text.measure(len, e.length);
      c.text.draw(c.r, {Font::Medium, 21, kWhite, 33}, r.x + 4, ty, e.title, r.w - 8 - lw - 10);
      c.text.draw(c.r, len, r.x + r.w - 4 - lw, ty, e.length);
    }
    c.r.pop_clip();
    ui::strip_arrows(c, s, y);
  }

  float y = kView + 596 - scroll_.value();
  ui::heading(c, kFileX, y - 62, "About this file", "");
  for (const auto& [what, value] : page_.file) {
    c.text.draw(c.r, {Font::Regular, 24, kMuted, 46}, kFileX, y, what);
    c.text.draw(c.r, {Font::Regular, 24, kWhite, 46}, kFileX + 150, y, value, kContentRight - kFileX - 150);
    y += 46;
  }

  if (has(kCollection)) {
    const auto& s = strips_[kCollection];
    y = part_y(kCollection);
    ui::heading(c, kContentX, y - 60, "In the same collection", page_.collection.title + ", " + std::to_string(s.count()) + " movies");
    size_t from = 0, to = 0;
    s.visible(from, to);
    c.r.push_clip({kContentX - 12, y - 12, s.right() - kContentX + 24, 144});
    for (size_t i = from; i < to; ++i) {
      const ui::Rect r = s.rect(i, y);
      const auto& m = page_.collection.items[i];
      c.r.rect(r, kPanel, 20);
      // The picture's right corners go under the panel's colour again, so only its left ones are round.
      ui::picture(c, data::sized(m.art, 180, 120), {r.x, r.y, 180, r.h}, 20, 2);
      c.r.rect({r.x + 160, r.y, 40, r.h}, kPanel);
      if (part_ == kCollection && s.focus() == i) ui::focus_ring(c, r, 20);
      c.text.draw(c.r, {Font::Medium, 25, kWhite, 38}, r.x + 180, r.y + 23, m.title, r.w - 200);
      c.text.draw(c.r, {Font::Regular, 23, kMuted, 35}, r.x + 180, r.y + 60, m.id == page_.card.id ? m.year + ", this one" : m.year);
    }
    c.r.pop_clip();
    ui::strip_arrows(c, s, y);
  }
}

app::Outcome MovieScreen::press_button(Btn b) {
  app::Outcome out;
  switch (b) {
    case Btn::Play: play("", false); break;
    case Btn::Restart: play("", true); break;
    case Btn::Trailer: play(page_.trailer, true); break;
    case Btn::Info: out.open = std::make_unique<MovieDetails>(svc_, page_); break;
  }
  return out;
}

app::Outcome MovieScreen::press() {
  app::Outcome out;
  const size_t i = strips_[part_].focus();
  switch (part_) {
    case kButtons:
      if (button_ < buttons_.size()) return press_button(buttons_[button_].id);
      break;
    case kSimilar: out.open = std::make_unique<MovieScreen>(svc_, page_.similar[i]); break;
    case kCast:
      if (!page_.cast[i].id.empty()) out.open = std::make_unique<LibraryScreen>(svc_, data::MovieChoice{.person = page_.cast[i].id}, page_.cast[i].name);
      break;
    case kExtras: play(page_.extras[i].id, true); break;
    case kCollection:
      if (page_.collection.items[i].id != page_.card.id) out.open = std::make_unique<MovieScreen>(svc_, page_.collection.items[i]);
      break;
    case kParts: break;
  }
  return out;
}

app::Outcome MovieScreen::input(ui::Ctx&, const platform::Input& in) {
  app::Outcome out;
  if (in.action == Action::Back) {
    // From further down, first back to the top.
    if (part_ >= kCast) go_to(kButtons);
    else out.close = true;
    return out;
  }
  if (!loaded_ || !problem_.empty()) {
    if ((in.action == Action::Ok || in.pointer_click) && !loading_) load();
    if (in.action == Action::Left) out.menu = true;
    return out;
  }
  const auto next = [&](int way) {
    for (int p = part_ + way; p >= 0 && p < kParts; p += way)
      if (has(static_cast<Part>(p))) return go_to(static_cast<Part>(p));
  };
  if (in.wheel != 0) {
    next(in.wheel > 0 ? -1 : 1);
    return out;
  }
  if (in.pointer_moved || in.pointer_click) {
    const bool below = scroll_.target() > 0;
    if (!below)
      for (size_t i = 0; i < buttons_.size(); ++i)
        if (buttons_[i].box.contains(in.px, in.py)) {
          part_ = kButtons;
          button_ = i;
          return in.pointer_click ? press() : std::move(out);
        }
    for (const Part p : {kSimilar, kCast, kExtras, kCollection}) {
      if ((p >= kCast) != below || !has(p)) continue;
      const float y = part_y(p);
      if (const size_t i = strips_[p].hit(in.px, in.py, y); i < strips_[p].count()) {
        part_ = p;
        strips_[p].select(i);
        return in.pointer_click ? press() : std::move(out);
      }
      if (const int way = in.pointer_click ? ui::strip_arrow_at(strips_[p], y, in.px, in.py) : 0) strips_[p].page(way);
    }
    return out;
  }
  switch (in.action) {
    case Action::Left:
      if (part_ == kButtons && button_ > 0) --button_;
      else if (part_ == kButtons || !strips_[part_].step(-1)) out.menu = !in.repeat;
      break;
    case Action::Right:
      if (part_ != kButtons) strips_[part_].step(1);
      else if (button_ + 1 < buttons_.size()) ++button_;
      break;
    case Action::Up: next(-1); break;
    case Action::Down: next(1); break;
    case Action::Play:
    case Action::PlayPause: return press_button(Btn::Play);
    case Action::Ok:
      if (!in.repeat) return press();
      break;
    default: break;
  }
  return out;
}

}  // namespace features
