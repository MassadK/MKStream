#include "features/show.h"

#include <algorithm>
#include <optional>
#include <utility>

#include "app/request.h"
#include "features/format_switches.h"
#include "features/language_panel.h"
#include "features/library.h"
#include "features/player.h"
#include "features/title_details.h"
#include "ui/people.h"

namespace features {

using namespace theme;
using platform::Action;

namespace {
constexpr float kView = 1080;  // how far down the second view is
// The page is the show's alone: no menu beside it, the same margin on both sides.
constexpr float kX = (kScreenW - kContentW) / 2, kRight = kX + kContentW;
constexpr float kTitleY = 60, kTitleH = 140, kFactsY = 218, kAboutY = 264, kButtonsY = 404, kSeenY = 490;
constexpr float kSeasonsY = 574, kSeasonsH = 52, kSeasonPad = 22, kSeasonsW = kContentW - 330;
constexpr float kEpisodesY = 652, kEpisodeGap = 24, kHintY = 1030;
constexpr size_t kEpisodesShown = 4;
constexpr float kEpisodeW = (kContentW - (kEpisodesShown - 1) * kEpisodeGap) / kEpisodesShown, kEpisodeH = kEpisodeW * 9 / 16;
}  // namespace

ShowScreen::ShowScreen(app::Services& svc, data::MovieCard card) : svc_(svc) {
  page_.card = std::move(card);
  episodes_ = ui::strip_of(kEpisodesShown, kX, kEpisodeW, kEpisodeH, kEpisodeGap);
  cast_ = ui::cast_strip(kX);
  extras_ = ui::strip_of(kEpisodesShown, kX, kEpisodeW, kEpisodeH, kEpisodeGap);
  scroll_.set_limits(0, kView);
  load();
}

void ShowScreen::load() {
  loading_ = true;
  // In order: after the place in an episode that was just left reached the PC.
  app::request<data::ShowPage>(svc_, alive_, {"/api/shows/" + page_.card.id, "", true}, data::read_show_page, [this](data::ShowPage fresh, const std::string& problem) {
    loading_ = false;
    problem_ = problem;
    if (problem.empty()) take(std::move(fresh));
  });
}

void ShowScreen::take(data::ShowPage fresh) {
  const std::string was_next = page_.next_id;
  const std::string was_on = season_ < page_.seasons.size() && episodes_.focus() < episodes_.count() ? page_.seasons[season_].episodes[episodes_.focus()].id : "";
  page_ = std::move(fresh);
  loaded_ = true;
  cast_.set_count(page_.cast.size());
  extras_.set_count(page_.extras.size());
  // The episodes stand at the one to go on with, also after one was seen to its end; else where they were.
  size_t season = 0, episode = 0;
  if (!page_.find(page_.next_id != was_next ? page_.next_id : was_on, season, episode)) page_.find(page_.next_id, season, episode);
  episodes_.set_count(0);
  choose_season(season, episode);
  if (!has(part_)) go_to(kButtons);
}

void ShowScreen::choose_season(size_t season, size_t episode) {
  season_ = season;
  episodes_.set_count(season < page_.seasons.size() ? page_.seasons[season].episodes.size() : 0);
  episodes_.select(episode);
}

bool ShowScreen::has(Part p) const {
  switch (p) {
    case kButtons: return true;
    case kSeasons: return page_.seasons.size() > 1;
    case kEpisodes: return episodes_.count() > 0;
    case kCast: return cast_.count() > 0;
    case kExtras: return extras_.count() > 0;
    case kParts: break;
  }
  return false;
}

float ShowScreen::part_y(Part p) const {
  constexpr float kAt[] = {kButtonsY, kSeasonsY, kEpisodesY, kView + 232, kView + 610};
  return (p == kExtras && !has(kCast) ? kView + 232 : kAt[p]) - scroll_.value();
}

const char* ShowScreen::hint(Btn b) const {
  if (b == Btn::Info) return "Details, watched, Fix match";
  if (b == Btn::Language) return "Spoken language";
  if (b == Btn::TrueHd) return switch_hint(page_, Format::TrueHd);
  if (b == Btn::DolbyVision) return switch_hint(page_, Format::DolbyVision);
  return "";
}

void ShowScreen::go_to(Part p) {
  part_ = p;
  scroll_.to(p >= kCast ? kView : 0);
}

void ShowScreen::play(const std::string& path, bool from_start) {
  if (starting_) return;
  starting_ = true;
  app::request<data::VideoItem>(svc_, alive_, {path, "", true}, data::read_video_item, [this, from_start](data::VideoItem v, const std::string& problem) {
    starting_ = false;
    note_ = problem;
    const int64_t at = from_start ? 0 : v.resume_ms;
    if (problem.empty()) video_ = {std::move(v), at};
  });
}

app::Outcome ShowScreen::poll() {
  app::Outcome out;
  out.note = std::exchange(note_, "");
  if (video_) {
    auto [item, at] = *std::exchange(video_, std::nullopt);
    out.open = std::make_unique<PlayerScreen>(svc_, std::move(item), at);
  }
  return out;
}

void ShowScreen::lay_out_seasons(ui::Ctx& c) {
  tabs_.clear();
  if (!has(kSeasons)) return;
  float x = kX - kSeasonPad;
  for (const auto& s : page_.seasons) {
    // As wide as when it is chosen, so nothing shifts.
    const float w = c.text.measure({Font::SemiBold, 27, kWhite}, s.name) + 2 * kSeasonPad;
    tabs_.push_back({x, kSeasonsY, w, kSeasonsH});
    x += w;
  }
  tabs_scroll_.set_limits(0, std::max(0.f, x - kX - kSeasonsW));
  const ui::Rect& t = tabs_[season_];
  if (t.x + kSeasonPad - tabs_scroll_.target() < kX) tabs_scroll_.to(t.x + kSeasonPad - kX);
  if (t.x + t.w - tabs_scroll_.target() > kX + kSeasonsW) tabs_scroll_.to(t.x + t.w - kX - kSeasonsW);
}

void ShowScreen::update(ui::Ctx& c) {
  scroll_.update(c.dt_ms, 60);
  lay_out_seasons(c);
  tabs_scroll_.update(c.dt_ms, 55);
  for (auto* s : {&episodes_, &cast_, &extras_}) s->update(c.dt_ms);
  backdrop_.show(page_.card.art);
}

void ShowScreen::draw(ui::Ctx& c) {
  const float down = scroll_.value() / kView;
  backdrop_.draw(c, 1 - 0.7f * down);
  ui::clock(c, kRight, 36, 25);
  if (down < 1) {
    // The episodes' names and texts are read over any artwork.
    c.r.gradient({0, 430 - scroll_.value(), kScreenW, 650}, ui::Dir::Down, {{0, kBackground.with_alpha(0)}, {0.25f, kBackground.with_alpha(135)}, {1, kBackground.with_alpha(205)}});
    draw_top(c);
  }
  if (down > 0) draw_below(c);
}

void ShowScreen::draw_top(ui::Ctx& c) {
  const float up = scroll_.value();
  ui::movie_title(c, page_.card, {kX, kTitleY - up, 1000, kTitleH}, 96);
  ui::movie_facts(c, page_.card, kX, kFactsY - up);
  ui::paragraph(c, loaded_ ? page_.summary : page_.card.about, kX, kAboutY - up, 900, 3);
  if (!problem_.empty()) {
    c.text.draw(c.r, {Font::Regular, 27, kMuted}, kX, kButtonsY + 10 - up, problem_ + " Press OK to try again.", kContentW);
    return;
  }
  if (!loaded_) return;
  const auto was = button_ < buttons_.size() ? std::optional(buttons_[button_].id) : std::nullopt;
  buttons_.clear();
  float x = kX;
  const auto add = [&](Btn id, const char* icon, const std::string& label) {
    const bool on = part_ == kButtons && button_ == buttons_.size();
    const ui::Rect r = ui::button(c, x, kButtonsY - up, icon, label, on);
    buttons_.push_back({id, r});
    x += r.w + (on ? 24.f : 16.f);
  };
  const auto add_switch = [&](Btn id, Format f) {
    if (!switch_of(page_, f).there) return;
    const bool on = part_ == kButtons && button_ == buttons_.size();
    const ui::Rect r = ui::switch_button(c, x, kButtonsY - up, switch_name(f), switch_of(page_, f).on, on);
    buttons_.push_back({id, r});
    x += r.w + (on ? 24.f : 16.f);
  };
  if (!page_.next_id.empty()) add(Btn::Play, "play", page_.next_label);
  if (page_.resume) add(Btn::Restart, "", "From the start");
  add_switch(Btn::TrueHd, Format::TrueHd);
  add_switch(Btn::DolbyVision, Format::DolbyVision);
  if (!page_.languages.all.empty()) add(Btn::Language, "voice", page_.languages.now);
  if (!page_.trailer.empty()) add(Btn::Trailer, "", "Trailer");
  add(Btn::Info, "info", "");
  // Others may have come or gone since: on the same one still, else on the first.
  const auto same = std::ranges::find_if(buttons_, [&](const auto& b) { return was == b.id; });
  button_ = same == buttons_.end() ? 0 : static_cast<size_t>(same - buttons_.begin());
  if (part_ == kButtons) c.text.draw(c.r, {Font::Regular, 24, kSoft, 66}, x + 6, kButtonsY - up, hint(buttons_[button_].id), kRight - x - 6);

  const gfx::TextStyle quiet{Font::Regular, 24, kMuted, 36}, clear{Font::Regular, 24, kWhite, 36};
  float tx = kX;
  if (page_.seen > 0 && page_.total > 0) {
    const float share = std::min(1.f, static_cast<float>(page_.seen) / static_cast<float>(page_.total));
    c.r.rect({kX, kSeenY + 15 - up, 360, 7}, kWhite.with_alpha(77), 3.5f);
    c.r.rect({kX, kSeenY + 15 - up, std::max(7.f, 360 * share), 7}, kWhite, 3.5f);
    tx += 380;
    tx += 40 + c.text.draw(c.r, {Font::Regular, 24, kSoft, 36}, tx, kSeenY - up, std::to_string(page_.seen) + " of " + std::to_string(page_.total) + (page_.total == 1 ? " episode watched" : " episodes watched"));
  }
  if (const std::string cast = ui::cast_names(page_.cast, 3); !cast.empty()) {
    tx += c.text.draw(c.r, quiet, tx, kSeenY - up, "With ");
    c.text.draw(c.r, clear, tx, kSeenY - up, cast, kRight - tx);
  }
  if (!has(kEpisodes)) {
    c.text.draw(c.r, {Font::Regular, 27, kMuted}, kX, kEpisodesY - up, "Plex has no episodes for this show.");
  } else {
    draw_seasons(c);
    draw_episodes(c);
  }
  if (!has(kCast) && !has(kExtras)) return;
  // Where the rest is, for whoever hasn't been down there yet.
  c.icons.draw(c.r, "down", {kX, kHintY + 4 - up, 28, 28}, kSoft);
  c.text.draw(c.r, {Font::Regular, 24, kSoft, 36}, kX + 42, kHintY - up, !has(kExtras) ? "Cast" : has(kCast) ? "Cast and extras" : "Extras");
}

// The names stand in a line, the open one white with a stroke under it. No shapes around them until one is selected.
void ShowScreen::draw_seasons(ui::Ctx& c) {
  const float y = part_y(kSeasons);
  if (!has(kSeasons)) {
    ui::heading(c, kX, y + 5, page_.seasons[season_].name, "");
  } else {
    c.r.push_clip({kX - kSeasonPad - 2, y - 4, kSeasonsW + kSeasonPad + 4, kSeasonsH + 8});
    for (size_t i = 0; i < tabs_.size(); ++i) {
      ui::Rect r = tabs_[i];
      r.x -= tabs_scroll_.value();
      r.y = y;
      const bool open = i == season_, on = open && part_ == kSeasons;
      if (on) c.r.rect(r, kWhite, 18);
      else if (open) c.r.rect({r.x + kSeasonPad, r.y + r.h - 5, r.w - 2 * kSeasonPad, 4}, kWhite, 2);
      c.text.draw(c.r, {open ? Font::SemiBold : Font::Regular, 27, on ? kBackground : open ? kWhite : kMuted, r.h}, r.x + kSeasonPad, r.y, page_.seasons[i].name);
    }
    c.r.pop_clip();
  }
  // Which of them are on view.
  size_t from = 0, to = 0;
  episodes_.visible(from, to);
  const std::string all = std::to_string(episodes_.count());
  const std::string text = episodes_.count() <= kEpisodesShown ? all + (episodes_.count() == 1 ? " episode" : " episodes") : std::to_string(from + 1) + " to " + std::to_string(to) + " of " + all + " episodes";
  const gfx::TextStyle st{Font::Regular, 24, kSoft, kSeasonsH};
  c.text.draw(c.r, st, kRight - c.text.measure(st, text), y, text);
}

void ShowScreen::draw_episodes(ui::Ctx& c) {
  const float y = part_y(kEpisodes);
  const auto& episodes = page_.seasons[season_].episodes;
  size_t from = 0, to = 0;
  episodes_.visible(from, to);
  c.r.push_clip({kX - 12, y - 12, kContentW + 24, kEpisodeH + 140});
  for (size_t i = from; i < to; ++i) {
    const ui::Rect r = episodes_.rect(i, y);
    const auto& e = episodes[i];
    const bool on = part_ == kEpisodes && episodes_.focus() == i;
    const std::string still = data::sized(e.picture, r.w, r.h);
    ui::picture(c, still, r, 20, 1);
    if (still.empty() || c.images.failed(still)) c.icons.draw(c.r, "play", {r.x + r.w / 2 - 28, r.y + r.h / 2 - 28, 56, 56}, kMuted);
    ui::marks(c, r, e.watched, e.progress, 20);
    if (on) ui::focus_ring(c, r, 20);
    float ty = r.y + r.h + (on ? 18.f : 14.f);
    const gfx::TextStyle len{Font::Regular, 22, kMuted, 36};
    const float lw = c.text.measure(len, e.length);
    c.text.draw(c.r, {Font::Medium, 25, kWhite, 36}, r.x + 4, ty, e.title, r.w - 8 - lw - 14);
    c.text.draw(c.r, len, r.x + r.w - 4 - lw, ty, e.length);
    ty += 37;
    const gfx::TextStyle about{Font::Regular, 21, kMuted, 30};
    const auto lines = c.text.wrap(about, r.w - 8, e.about);
    for (size_t k = 0; k < lines.size() && k < 2; ++k, ty += 30) c.text.draw(c.r, about, r.x + 4, ty, k == 1 && lines.size() > 2 ? lines[k] + "…" : lines[k], r.w - 8);
  }
  c.r.pop_clip();
  ui::strip_arrows(c, episodes_, y);
  // The next ones, so moving on finds them ready.
  for (size_t i = to; i < std::min(episodes.size(), to + kEpisodesShown); ++i) c.images.warm(data::sized(episodes[i].picture, kEpisodeW, kEpisodeH), 50);
}

void ShowScreen::draw_below(ui::Ctx& c) {
  ui::movie_title(c, page_.card, {kX, kView - scroll_.value() + 66, 760, 76}, 56);
  if (has(kCast)) ui::cast_row(c, page_.cast, cast_, part_y(kCast), part_ == kCast);
  if (has(kExtras)) ui::extras_row(c, page_.extras, extras_, part_y(kExtras), part_ == kExtras);
}

app::Outcome ShowScreen::details() {
  app::Outcome out;
  const std::string at = "/api/shows/" + page_.card.id;
  const bool seen = page_.card.watched, anime = page_.anime;
  std::vector<Change> changes;
  const auto watched = [&](const std::string& what, bool now, const std::string& season) {
    changes.push_back({"Mark " + what + (now ? " as not watched" : " as watched"), now, at + "/watched", std::string("{\"watched\":") + (now ? "false" : "true") + ",\"season\":" + json::quote(season) + "}",
                       now ? "Marked as not watched" : "Marked as watched"});
  };
  if (has(kSeasons)) watched(page_.seasons[season_].name, page_.seasons[season_].watched(), page_.seasons[season_].id);
  watched("the whole show", seen, "");
  changes.push_back({"Anime show", anime, at + "/anime", anime ? "{\"anime\":false}" : "{\"anime\":true}", anime ? "No longer counted as anime" : "Counted as anime"});
  out.open = std::make_unique<TitleDetails>(svc_, page_, std::move(changes));
  return out;
}

app::Outcome ShowScreen::press_button(Btn b) {
  switch (b) {
    case Btn::Play:
    case Btn::Restart:
      if (!page_.next_id.empty()) play("/api/episodes/" + page_.next_id + "/play", b == Btn::Restart);
      break;
    case Btn::TrueHd: note_ = press_switch(svc_, page_, Format::TrueHd, "/api/shows"); break;
    case Btn::DolbyVision: note_ = press_switch(svc_, page_, Format::DolbyVision, "/api/shows"); break;
    case Btn::Language: {
      app::Outcome out;
      // The page is asked for again when it is back on top: another language can have other formats.
      out.open = std::make_unique<LanguagePanel>(page_.languages, true, [this](const std::string& language) {
        page_.languages.now = language;
        app::tell(svc_, "/api/shows/" + page_.card.id + "/language", "{\"language\":" + json::quote(language) + "}");
      });
      return out;
    }
    case Btn::Trailer: play("/api/shows/" + page_.card.id + "/play?extra=" + page_.trailer, true); break;
    case Btn::Info: return details();
  }
  return {};
}

app::Outcome ShowScreen::press() {
  app::Outcome out;
  switch (part_) {
    case kButtons:
      if (button_ < buttons_.size()) return press_button(buttons_[button_].id);
      break;
    case kSeasons: go_to(kEpisodes); break;
    case kEpisodes: play("/api/episodes/" + page_.seasons[season_].episodes[episodes_.focus()].id + "/play", false); break;
    case kCast:
      if (const auto& p = page_.cast[cast_.focus()]; !p.id.empty()) out.open = std::make_unique<LibraryScreen>(svc_, data::MovieChoice{.kind = data::Kind::Shows, .person = p.id}, p.name);
      break;
    case kExtras: play("/api/shows/" + page_.card.id + "/play?extra=" + page_.extras[extras_.focus()].id, true); break;
    case kParts: break;
  }
  return out;
}

app::Outcome ShowScreen::input(ui::Ctx&, const platform::Input& in) {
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
    // Over the page, not over its parts: the first view, then the second.
    if (in.wheel > 0) go_to(part_ >= kCast ? kEpisodes : part_);
    else if (part_ < kCast) go_to(has(kCast) ? kCast : has(kExtras) ? kExtras : part_);
    if (!has(part_)) go_to(kButtons);
    return out;
  }
  if (in.pointer_moved || in.pointer_click) {
    const bool below = scroll_.target() > 0;
    if (!below) {
      if (in.pointer_click && in.py > kHintY - 8) {
        go_to(has(kCast) ? kCast : has(kExtras) ? kExtras : part_);
        return out;
      }
      for (size_t i = 0; i < buttons_.size(); ++i)
        if (buttons_[i].box.contains(in.px, in.py)) {
          part_ = kButtons;
          button_ = i;
          return in.pointer_click ? press() : std::move(out);
        }
      for (size_t i = 0; i < tabs_.size() && in.pointer_click; ++i)
        if (tabs_[i].contains(in.px + tabs_scroll_.value(), in.py) && in.px < kX + kSeasonsW) {
          part_ = kSeasons;
          if (i != season_) choose_season(i, 0);
          return out;
        }
    }
    for (const Part p : {kEpisodes, kCast, kExtras}) {
      if ((p >= kCast) != below || !has(p)) continue;
      const float y = part_y(p);
      if (const size_t i = strip(p).hit(in.px, in.py, y); i < strip(p).count()) {
        part_ = p;
        strip(p).select(i);
        return in.pointer_click ? press() : std::move(out);
      }
      if (const int way = in.pointer_click ? ui::strip_arrow_at(strip(p), y, in.px, in.py) : 0) strip(p).page(way);
    }
    return out;
  }
  switch (in.action) {
    case Action::Left:
    case Action::Right: {
      const int way = in.action == Action::Right ? 1 : -1;
      const bool more = way > 0 ? season_ + 1 < page_.seasons.size() : season_ > 0;
      const size_t beside = way > 0 ? season_ + 1 : season_ - 1;
      if (part_ == kButtons) {
        if (way > 0 ? button_ + 1 < buttons_.size() : button_ > 0) button_ = way > 0 ? button_ + 1 : button_ - 1;
      } else if (part_ == kSeasons) {
        if (more) choose_season(beside, 0);
      } else if (!strip(part_).step(way) && part_ == kEpisodes && more && !in.repeat) {
        // Past the last episode comes the next season.
        choose_season(beside, way > 0 ? 0 : page_.seasons[beside].episodes.size() - 1);
      }
      break;
    }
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
