#include "features/movies.h"

#include <algorithm>
#include <utility>

#include "app/request.h"
#include "features/library.h"
#include "features/movie.h"

namespace features {

using namespace theme;
using platform::Action;

namespace {
constexpr float kTabsY = 446, kTabH = 58, kTabGap = 11, kTabPad = 25;
constexpr float kRowsY = 540, kPostersDy = 62, kRowStep = 492;
}  // namespace

std::string MoviesScreen::tab_name(size_t i) const { return i == 0 ? "Just added" : i == 1 ? "All movies" : data_.genres[i - 2]; }
float MoviesScreen::row_y(size_t row) const { return kRowsY + static_cast<float>(row) * kRowStep - rows_scroll_.value(); }

void MoviesScreen::load() {
  loading_ = true;
  // In order: after the place in a movie that was just left reached the PC.
  app::request<data::MovieRows>(svc_, alive_, {"/api/movies/rows?tab=" + http::encode(genre_), "", true}, data::read_movie_rows,
                                [this, asked = genre_](data::MovieRows fresh, const std::string& problem) {
                                  if (asked != genre_) return;
                                  loading_ = false;
                                  problem_ = problem;
                                  if (problem.empty()) take(std::move(fresh));
                                });
}

void MoviesScreen::take(data::MovieRows fresh) {
  const auto* was = on_tabs_ ? nullptr : selected();
  const std::string id = was ? was->id : "", row_title = was ? data_.rows[row_].title : "";
  data_ = std::move(fresh);
  std::vector<ui::Strip> old = std::exchange(strips_, {});
  for (size_t r = 0; r < data_.rows.size(); ++r) {
    strips_.push_back(r < old.size() ? old[r] : ui::poster_strip(1.5f));
    strips_[r].set_count(data_.rows[r].items.size());
  }
  rows_scroll_.set_limits(0, data_.rows.empty() ? 0 : static_cast<float>(data_.rows.size() - 1) * kRowStep);
  // The movie it was on may have moved: found again, in its row first.
  bool found = false;
  for (const bool same_row : {true, false})
    for (size_t r = 0; r < data_.rows.size() && !found && !id.empty(); ++r) {
      if (same_row && data_.rows[r].title != row_title) continue;
      const auto& items = data_.rows[r].items;
      const auto it = std::find_if(items.begin(), items.end(), [&](const auto& m) { return m.id == id; });
      if (it == items.end()) continue;
      go_to_row(r);
      strips_[r].select(static_cast<size_t>(it - items.begin()));
      found = true;
    }
  if (!found) go_to_row(std::min(row_, data_.rows.empty() ? 0 : data_.rows.size() - 1));
  if (data_.rows.empty()) on_tabs_ = true;
  else if (!loaded_) on_tabs_ = false;
  if (!loaded_ || (on_tabs_ && !data_.rows.empty())) head_ = data_.rows.empty() ? data::MovieCard{} : data_.rows[0].items[0];
  loaded_ = true;
}

void MoviesScreen::go_to_row(size_t row) {
  row_ = row;
  rows_scroll_.to(static_cast<float>(row) * kRowStep);
}

const data::MovieCard* MoviesScreen::selected() const {
  if (row_ >= data_.rows.size()) return nullptr;
  const auto& items = data_.rows[row_].items;
  const size_t i = strips_[row_].focus();
  return i < items.size() ? &items[i] : nullptr;
}

void MoviesScreen::lay_out_tabs(ui::Ctx& c) {
  tabs_.clear();
  float x = kContentX;
  for (size_t i = 0; i < tab_count(); ++i) {
    // As wide as when it is chosen, so nothing shifts.
    const float w = c.text.measure({Font::SemiBold, 24, kWhite}, tab_name(i)) + 2 * kTabPad;
    tabs_.push_back({x, kTabsY, w, kTabH});
    x += w + kTabGap;
  }
  tabs_scroll_.set_limits(0, std::max(0.f, x - kTabGap - kContentRight));
  const ui::Rect& t = tabs_[std::min(tab_, tabs_.size() - 1)];
  if (t.x - tabs_scroll_.target() < kContentX) tabs_scroll_.to(t.x - kContentX);
  if (t.x + t.w - tabs_scroll_.target() > kContentRight) tabs_scroll_.to(t.x + t.w - kContentRight);
}

void MoviesScreen::update(ui::Ctx& c) {
  lay_out_tabs(c);
  tabs_scroll_.update(c.dt_ms, 55);
  rows_scroll_.update(c.dt_ms, 55);
  for (auto& s : strips_) s.update(c.dt_ms);
  if (const auto* m = on_tabs_ ? nullptr : selected(); m) head_ = *m;
  backdrop_.show(head_.art);
}

void MoviesScreen::draw(ui::Ctx& c) {
  backdrop_.draw(c, 810);
  ui::clock(c, kContentRight, 36, 25);
  // Only the main screen shows the version.
  c.text.draw(c.r, {Font::Regular, 20, kFaint}, 28, 1034, "v" MKS_VERSION);
  if (!head_.id.empty()) ui::movie_head(c, head_);
  if (!loaded_ || data_.total == 0) {
    c.text.draw(c.r, {Font::SemiBold, 64, kWhite}, kContentX - 3, 66, "Movies");
    const std::string text = !problem_.empty() ? problem_ + " Press OK to try again."
                             : !loaded_        ? "Getting your movies from Plex…"
                                               : "No movies here yet. Choose a movie library in Settings, Libraries.";
    c.text.draw(c.r, {Font::Regular, 27, kMuted}, kContentX, 180, text, kContentW);
    return;
  }
  c.r.push_clip({kContentX - 12, kTabsY - 12, kContentW + 24, kTabH + 24});
  for (size_t i = 0; i < tabs_.size(); ++i) {
    ui::Rect r = tabs_[i];
    r.x -= tabs_scroll_.value();
    // Whole ones only; the arrow says that there are more.
    if (r.x + r.w > kContentRight + 1 || r.x < kContentX - 1) continue;
    ui::pill(c, r, tab_name(i), i == 0 ? genre_.empty() : i > 1 && data_.genres[i - 2] == genre_, on_tabs_ && i == tab_, 24);
  }
  c.r.pop_clip();
  if (tabs_scroll_.target() < tabs_scroll_.max()) c.icons.draw(c.r, "right", {kContentRight + 6, kTabsY + 13, 32, 32}, kMuted);
  if (tabs_scroll_.target() > 0) c.icons.draw(c.r, "left", {kContentX - 44, kTabsY + 13, 32, 32}, kMuted);
  // Rows leave under the tabs. The next one's name shows below, its posters wait outside the screen.
  c.r.push_clip({0, kRowsY - 6, kScreenW, kScreenH - kRowsY + 6});
  for (size_t r = 0; r < data_.rows.size(); ++r) {
    const float y = row_y(r);
    if (y > kScreenH || y + kRowStep < kRowsY) continue;
    ui::heading(c, kContentX, y - 6, data_.rows[r].title, data_.rows[r].note);
    if (y + kPostersDy > kScreenH) continue;
    ui::poster_row(c, data_.rows[r].items, strips_[r], y + kPostersDy, !on_tabs_ && r == row_, r == row_ ? 1 : 2);
    ui::strip_arrows(c, strips_[r], y + kPostersDy);
  }
  c.r.pop_clip();
}

app::Outcome MoviesScreen::press_tab() {
  app::Outcome out;
  if (tab_ == 1) {
    out.open = std::make_unique<LibraryScreen>(svc_, data::MovieChoice{}, "");
    return out;
  }
  const std::string pick = tab_ == 0 ? "" : data_.genres[tab_ - 2];
  if (pick != genre_) {
    genre_ = pick;
    strips_.clear();
    data_.rows.clear();
    go_to_row(0);
    load();
  }
  return out;
}

app::Outcome MoviesScreen::open_selected() {
  app::Outcome out;
  if (const auto* m = selected()) out.open = std::make_unique<MovieScreen>(svc_, *m);
  return out;
}

app::Outcome MoviesScreen::input(ui::Ctx&, const platform::Input& in) {
  app::Outcome out;
  if (!loaded_ || data_.total == 0) {
    if (in.action == Action::Back) out.leave = true;
    if (in.action == Action::Left) out.menu = true;
    if ((in.action == Action::Ok || in.pointer_click) && !loading_) load();
    return out;
  }
  if (in.wheel != 0 && !data_.rows.empty()) {
    if (in.wheel > 0 && row_ > 0) go_to_row(row_ - 1);
    if (in.wheel < 0 && row_ + 1 < data_.rows.size()) go_to_row(row_ + 1);
    on_tabs_ = false;
    return out;
  }
  if (in.pointer_moved || in.pointer_click) {
    for (size_t i = 0; i < tabs_.size(); ++i)
      if (tabs_[i].contains(in.px + tabs_scroll_.value(), in.py)) {
        on_tabs_ = true;
        tab_ = i;
        return in.pointer_click ? press_tab() : std::move(out);
      }
    if (in.pointer_click && in.py >= kTabsY && in.py < kTabsY + kTabH) {
      // The arrows beside the tabs: on to the next ones that don't show.
      for (size_t i = 0; i < tabs_.size(); ++i) {
        const float x = tabs_[i].x - tabs_scroll_.target();
        if (in.px > kContentRight ? x + tabs_[i].w > kContentRight + 1 : in.px < kContentX && x < kContentX - 1 && (i + 1 == tabs_.size() || tabs_[i + 1].x - tabs_scroll_.target() >= kContentX - 1)) {
          on_tabs_ = true;
          tab_ = i;
          break;
        }
      }
      return out;
    }
    if (row_ >= strips_.size()) return out;
    auto& strip = strips_[row_];
    const float y = row_y(row_) + kPostersDy;
    if (const size_t i = strip.hit(in.px, in.py, y); i < strip.count()) {
      on_tabs_ = false;
      strip.select(i);
      return in.pointer_click ? open_selected() : std::move(out);
    }
    if (!in.pointer_click) return out;
    if (const int way = ui::strip_arrow_at(strip, y, in.px, in.py)) strip.page(way);
    else if (in.py > kRowsY + kRowStep - 12 && row_ + 1 < data_.rows.size()) go_to_row(row_ + 1);
    return out;
  }
  switch (in.action) {
    case Action::Left:
      if (on_tabs_ ? tab_ == 0 : !strips_[row_].step(-1)) out.menu = !in.repeat;
      else if (on_tabs_) --tab_;
      break;
    case Action::Right:
      if (!on_tabs_) strips_[row_].step(1);
      else if (tab_ + 1 < tab_count()) ++tab_;
      break;
    case Action::Up:
      if (on_tabs_) break;
      if (row_ > 0) go_to_row(row_ - 1);
      else on_tabs_ = true;
      break;
    case Action::Down:
      if (on_tabs_) on_tabs_ = data_.rows.empty();
      else if (row_ + 1 < data_.rows.size()) go_to_row(row_ + 1);
      break;
    case Action::Back:
      if (on_tabs_) {
        out.leave = true;
      } else {
        go_to_row(0);
        on_tabs_ = true;
      }
      break;
    case Action::Ok:
      if (!in.repeat) return on_tabs_ ? press_tab() : open_selected();
      break;
    default: break;
  }
  return out;
}

}  // namespace features
