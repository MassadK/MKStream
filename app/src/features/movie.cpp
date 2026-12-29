#include "features/movie.h"

#include <algorithm>
#include <ctime>
#include <optional>
#include <utility>

#include "app/request.h"
#include "features/format_switches.h"
#include "features/language_panel.h"
#include "features/library.h"
#include "features/player.h"
#include "features/title_details.h"
#include "theme/text_util.h"
#include "ui/people.h"

namespace features {

using namespace theme;
using platform::Action;

namespace {
constexpr float kView = 1080;  // how far down the second view is
// The page is the movie's alone: no menu beside it, the same margin on both sides.
constexpr float kX = (kScreenW - kContentW) / 2, kRight = kX + kContentW;
constexpr float kTitleY = 290, kTitleH = 170, kFactsY = 484, kAboutY = 536, kHintY = 1004;
// The second view: the file at the left, the extras and the collection beside it.
constexpr float kFileW = 580, kRestX = kX + 648, kRestW = kRight - kRestX;
}  // namespace

MovieScreen::MovieScreen(app::Services& svc, data::MovieCard card) : svc_(svc) {
  page_.card = std::move(card);
  strips_[kCast] = ui::cast_strip(kX);
  strips_[kExtras] = ui::strip_of(4, kRestX, (kRestW - 60) / 4, 140, 20);
  strips_[kCollection] = ui::strip_of(2, kRestX, (kRestW - 16) / 2, 120, 16);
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
    strips_[kCast].set_count(page_.cast.size());
    strips_[kExtras].set_count(page_.extras.size());
    strips_[kCollection].set_count(page_.collection.items.size());
    if (!has(part_)) go_to(kButtons);
  });
}

bool MovieScreen::has(Part p) const { return p == kButtons || (p < kParts && strips_[p].count() > 0); }

float MovieScreen::part_y(Part p) const {
  constexpr float kAt[] = {0, kView + 232, kView + 596, kView + 896};
  float y = kAt[p];
  if (p == kCollection && page_.extras.empty()) y = kView + 596;
  return y - scroll_.value();
}

const char* MovieScreen::hint(Btn b) const {
  if (b == Btn::Info) return "Details, watched, Fix match";
  if (b == Btn::Language) return "Spoken language";
  if (b == Btn::TrueHd) return switch_hint(page_, Format::TrueHd);
  if (b == Btn::DolbyVision) return switch_hint(page_, Format::DolbyVision);
  return "";
}

void MovieScreen::go_to(Part p) {
  part_ = p;
  scroll_.to(p >= kCast ? kView : 0);
}

void MovieScreen::play(const std::string& extra, bool from_start) {
  if (starting_) return;
  starting_ = true;
  app::request<data::VideoItem>(svc_, alive_, {"/api/movies/" + page_.card.id + "/play" + (extra.empty() ? "" : "?extra=" + extra), "", true}, data::read_video_item,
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
  backdrop_.draw(c, 1 - 0.7f * down);
  ui::clock(c, kRight, 36, 25);
  if (down < 1) draw_top(c);
  if (down > 0) draw_below(c);
}

void MovieScreen::draw_top(ui::Ctx& c) {
  const float up = scroll_.value();
  ui::movie_title(c, page_.card, {kX, kTitleY - up, 1000, kTitleH}, 112);
  ui::movie_facts(c, page_.card, kX, kFactsY - up);
  const float buttons_y = 34 + ui::paragraph(c, loaded_ ? page_.summary : page_.card.about, kX, kAboutY - up, 860, 4);
  if (!problem_.empty()) {
    c.text.draw(c.r, {Font::Regular, 27, kMuted}, kX, buttons_y + 10, problem_ + " Press OK to try again.", kContentW);
    return;
  }
  if (!loaded_) return;
  const auto was = button_ < buttons_.size() ? std::optional(buttons_[button_].id) : std::nullopt;
  buttons_.clear();
  float x = kX;
  const auto add = [&](Btn id, const char* icon, const char* label) {
    const bool on = part_ == kButtons && button_ == buttons_.size();
    const ui::Rect r = ui::button(c, x, buttons_y, icon, label, on);
    buttons_.push_back({id, r});
    x += r.w + (on ? 24.f : 16.f);
  };
  const auto add_switch = [&](Btn id, Format f) {
    if (!switch_of(page_, f).there) return;
    const bool on = part_ == kButtons && button_ == buttons_.size();
    const ui::Rect r = ui::switch_button(c, x, buttons_y, switch_name(f), switch_of(page_, f).on, on);
    buttons_.push_back({id, r});
    x += r.w + (on ? 24.f : 16.f);
  };
  const bool resume = page_.resume_ms > 0;
  add(Btn::Play, "play", resume ? "Resume" : page_.card.watched ? "Play again" : "Play");
  if (resume) add(Btn::Restart, "", "From the start");
  add_switch(Btn::TrueHd, Format::TrueHd);
  add_switch(Btn::DolbyVision, Format::DolbyVision);
  if (!page_.languages.all.empty()) add(Btn::Language, "voice", page_.languages.now.c_str());
  if (!page_.trailer.empty()) add(Btn::Trailer, "", "Trailer");
  add(Btn::Info, "info", "");
  // Others may have come or gone since: on the same one still, else on the first.
  const auto same = std::ranges::find_if(buttons_, [&](const auto& b) { return was == b.id; });
  button_ = same == buttons_.end() ? 0 : static_cast<size_t>(same - buttons_.begin());
  if (part_ == kButtons)
    c.text.draw(c.r, {Font::Regular, 24, kSoft, 66}, x + 6, buttons_y, hint(buttons_[button_].id), kRight - x - 6);

  float y = buttons_y + 90;
  if (resume && page_.duration_ms > 0) {
    const float share = std::clamp(static_cast<float>(page_.resume_ms) / static_cast<float>(page_.duration_ms), 0.f, 1.f);
    c.r.rect({kX, y + 15, 360, 7}, kWhite.with_alpha(77), 3.5f);
    c.r.rect({kX, y + 15, 360 * share, 7}, kWhite, 3.5f);
    const int64_t left = page_.duration_ms - page_.resume_ms;
    const std::time_t ends = std::time(nullptr) + static_cast<std::time_t>(left / 1000);
    std::tm lt{};
    localtime_r(&ends, &lt);
    c.text.draw(c.r, {Font::Regular, 24, kSoft, 36}, kX + 380, y, text::length_text(left) + " left, ends at " + text::clock_text(lt.tm_hour, lt.tm_min));
    y += 42;
  }
  const std::string cast = ui::cast_names(page_.cast, 3);
  const gfx::TextStyle quiet{Font::Regular, 24, kMuted, 36}, clear{Font::Regular, 24, kWhite, 36};
  float tx = kX;
  if (!page_.directors.empty()) {
    tx += c.text.draw(c.r, quiet, tx, y, "Directed by ");
    tx += c.text.draw(c.r, clear, tx, y, ui::listed(page_.directors, 2));
  }
  if (!cast.empty()) {
    tx += c.text.draw(c.r, quiet, tx, y, page_.directors.empty() ? "With " : ", with ");
    c.text.draw(c.r, clear, tx, y, cast, 1300 - tx);
  }
  // Where the rest is, for whoever hasn't been down there yet.
  c.icons.draw(c.r, "down", {kX, kHintY + 4 - up, 28, 28}, kSoft);
  c.text.draw(c.r, {Font::Regular, 24, kSoft, 36}, kX + 42, kHintY - up, has(kCast) ? "Cast, extras and file" : "Extras and file");
}

void MovieScreen::draw_below(ui::Ctx& c) {
  const float top = kView - scroll_.value();
  ui::movie_title(c, page_.card, {kX, top + 66, 760, 76}, 56);

  if (has(kCast)) ui::cast_row(c, page_.cast, strips_[kCast], part_y(kCast), part_ == kCast);
  if (has(kExtras)) ui::extras_row(c, page_.extras, strips_[kExtras], part_y(kExtras), part_ == kExtras);

  float y = kView + 596 - scroll_.value();
  ui::heading(c, kX, y - 62, "About this file", "");
  y += 5;
  for (const auto& [what, value] : page_.file) {
    const gfx::TextStyle quiet{Font::Regular, 24, kMuted, 35}, clear{Font::Regular, 24, kWhite, 35};
    c.text.draw(c.r, quiet, kX, y, what);
    // Several soundtracks or languages go on over a few lines.
    const auto lines = c.text.wrap(clear, kFileW - 150, value);
    for (size_t i = 0; i < lines.size() && i < 3; ++i, y += 35) c.text.draw(c.r, clear, kX + 150, y, i == 2 && lines.size() > 3 ? lines[i] + "…" : lines[i], kFileW - 150);
    y += 11;
  }

  if (has(kCollection)) {
    const auto& s = strips_[kCollection];
    y = part_y(kCollection);
    ui::heading(c, kRestX, y - 60, "In the same collection", page_.collection.title + ", " + std::to_string(s.count()) + " movies");
    size_t from = 0, to = 0;
    s.visible(from, to);
    c.r.push_clip({kRestX - 12, y - 12, s.right() - kRestX + 24, 144});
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
    case Btn::TrueHd: note_ = press_switch(svc_, page_, Format::TrueHd, "/api/movies"); break;
    case Btn::DolbyVision: note_ = press_switch(svc_, page_, Format::DolbyVision, "/api/movies"); break;
    case Btn::Language:
      // The page is asked for again when it is back on top: another language can have other formats.
      out.open = std::make_unique<LanguagePanel>(page_.languages, true, [this](const std::string& language) {
        page_.languages.now = language;
        app::tell(svc_, "/api/movies/" + page_.card.id + "/language", "{\"language\":" + json::quote(language) + "}");
      });
      break;
    case Btn::Trailer: play(page_.trailer, true); break;
    case Btn::Info: {
      const std::string at = "/api/movies/" + page_.card.id;
      const bool seen = page_.card.watched, anime = page_.anime;
      out.open = std::make_unique<TitleDetails>(svc_, page_, std::vector<Change>{
          {seen ? "Mark as not watched" : "Mark as watched", seen, at + "/watched", seen ? "{\"watched\":false}" : "{\"watched\":true}", seen ? "Marked as not watched" : "Marked as watched"},
          {"Anime movie", anime, at + "/anime", anime ? "{\"anime\":false}" : "{\"anime\":true}", anime ? "No longer counted as anime" : "Counted as anime"},
      });
      break;
    }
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
    if (!below && in.pointer_click && in.py > kHintY - 20) {
      next(1);
      return out;
    }
    if (!below)
      for (size_t i = 0; i < buttons_.size(); ++i)
        if (buttons_[i].box.contains(in.px, in.py)) {
          part_ = kButtons;
          button_ = i;
          return in.pointer_click ? press() : std::move(out);
        }
    for (const Part p : {kCast, kExtras, kCollection}) {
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
      else if (part_ != kButtons) strips_[part_].step(-1);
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
