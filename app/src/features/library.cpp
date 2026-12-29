#include "features/library.h"

#include <algorithm>
#include <cmath>
#include <utility>

#include "app/request.h"
#include "features/filter_panel.h"
#include "features/title.h"

namespace features {

using namespace theme;
using platform::Action;

namespace {
constexpr float kChipsY = 358, kChipH = 58, kGridY = 452;
constexpr size_t kRowsShown = 2;
constexpr size_t kPageRows = 6;  // channel up and down

std::string named(const std::vector<std::string>& some, const char* none) {
  if (some.empty()) return none;
  if (some.size() > 2) return some[0] + " and " + std::to_string(some.size() - 1) + " more";
  return some.size() == 2 ? some[0] + ", " + some[1] : some[0];
}
}  // namespace

LibraryScreen::LibraryScreen(app::Services& svc, data::MovieChoice choice, std::string person) : svc_(svc), choice_(std::move(choice)), person_(std::move(person)) {
  grid_.cols = 9;
  grid_.x = kContentX;
  grid_.y = kGridY;
  grid_.width = kContentW;
  grid_.gap_x = 20;
  grid_.gap_y = 30;
  grid_.cell_h = std::round(grid_.cell_w() * 1.5f);
  ask_filters();
  load();
}

void LibraryScreen::ask_filters() {
  if (std::exchange(asking_filters_, true)) return;
  app::request<data::MovieFilters>(svc_, alive_, {std::string(data::words(choice_.kind).api) + "/filters"}, data::read_movie_filters, [this](data::MovieFilters f, const std::string&) {
    asking_filters_ = false;
    filters_ = std::move(f);
  });
}

void LibraryScreen::load() {
  loading_ = true;
  app::request<data::MovieList>(svc_, alive_, {choice_.path(), "", true}, data::read_movie_list, [this, asked = choice_](data::MovieList fresh, const std::string& problem) {
    if (!(asked == choice_)) return;
    loading_ = false;
    problem_ = problem;
    if (!problem.empty()) return;
    const std::string id = focus_ < list_.items.size() ? list_.items[focus_].id : "";
    list_ = std::move(fresh);
    grid_.count = list_.items.size();
    scroll_.set_limits(0, grid_.rows() > kRowsShown ? static_cast<float>(grid_.rows() - kRowsShown) * (grid_.cell_h + grid_.gap_y) : 0);
    const auto it = std::find_if(list_.items.begin(), list_.items.end(), [&](const auto& m) { return m.id == id; });
    select(it != list_.items.end() ? static_cast<size_t>(it - list_.items.begin()) : std::min(focus_, grid_.count ? grid_.count - 1 : 0));
    if (list_.items.empty()) on_chips_ = true;
    else if (!loaded_) on_chips_ = false;
    loaded_ = true;
  });
}

void LibraryScreen::select(size_t i) {
  focus_ = i;
  const size_t row = i / static_cast<size_t>(grid_.cols);
  if (row < top_row_) top_row_ = row;
  if (row >= top_row_ + kRowsShown) top_row_ = row + 1 - kRowsShown;
  scroll_.to(static_cast<float>(top_row_) * (grid_.cell_h + grid_.gap_y));
}

ui::Rect LibraryScreen::cell(size_t i) const {
  ui::Rect r = grid_.cell(i);
  r.y -= scroll_.value();
  return r;
}

std::string LibraryScreen::chip_text(size_t i) const {
  switch (i) {
    case 0:
      for (const auto& s : filters_.sorts)
        if (s.id == choice_.sort) return s.name;
      return "Newest first";
    case 1: return named(choice_.genres, "All genres");
    case 2: return named(choice_.decades, "Any year");
    case 3: return named(choice_.qualities, "Any quality");
    default: return choice_.watched == "yes" ? "Watched" : choice_.watched == "no" ? "Not watched" : "Watched or not";
  }
}

void LibraryScreen::update(ui::Ctx& c) {
  scroll_.update(c.dt_ms, 55);
  if (focus_ < list_.items.size()) head_ = list_.items[focus_];
  else head_ = {};
  backdrop_.show(head_.art);
  float x = kContentX;
  for (size_t i = 0; i < kChips; ++i) {
    // Plex keeps the quality with each episode, not with a show.
    if (i == kQuality && choice_.kind != data::Kind::Movies) {
      chips_[i] = {x, kChipsY, 0, 0};
      continue;
    }
    const float w = c.text.measure({Font::Regular, 24, kSoft}, chip_text(i)) + 50;
    chips_[i] = {x, kChipsY, w, kChipH};
    x += w + 11;
  }
}

void LibraryScreen::draw(ui::Ctx& c) {
  backdrop_.draw(c);
  ui::clock(c, kContentRight, 36, 25);
  if (!head_.id.empty()) ui::movie_head(c, head_, 2);
  else c.text.draw(c.r, {Font::SemiBold, 64, kWhite}, kContentX - 3, 66, person_.empty() ? data::words(choice_.kind).all : person_);
  if (!loaded_ || !problem_.empty()) {
    if (head_.id.empty()) c.text.draw(c.r, {Font::Regular, 27, kMuted}, kContentX, 180, problem_.empty() ? data::words(choice_.kind).getting : problem_ + " Press OK to try again.", kContentW);
    if (!loaded_) return;
  }
  for (size_t i = 0; i < kChips; ++i)
    if (chips_[i].w > 0) ui::pill(c, chips_[i], chip_text(i), false, on_chips_ && i == chip_, 24);
  const gfx::TextStyle count{Font::Regular, 24, kWhite, kChipH};
  const std::string text = data::counted(choice_.kind, list_.total) + (person_.empty() ? "" : " with " + person_);
  c.text.draw(c.r, count, kContentRight - c.text.measure(count, text), kChipsY, text);
  if (list_.items.empty()) {
    c.text.draw(c.r, {Font::Regular, 27, kMuted}, kContentX, kGridY + 20, "Nothing fits these choices. Open one of them above to change it.");
    return;
  }
  // Whole rows only when it stands still.
  const float bottom = kGridY + static_cast<float>(kRowsShown) * (grid_.cell_h + grid_.gap_y) - grid_.gap_y;
  c.r.push_clip({kContentX - 12, kGridY - 12, kContentW + 24, bottom - kGridY + 24});
  size_t from = 0, to = 0;
  grid_.visible_rows(kGridY + scroll_.value() - 12, bottom + scroll_.value() + 12, from, to);
  const auto cols = static_cast<size_t>(grid_.cols);
  for (size_t i = from * cols; i < std::min(to * cols, list_.items.size()); ++i)
    if (i != focus_ || on_chips_) ui::poster(c, list_.items[i], cell(i), false, 1);
  if (!on_chips_ && focus_ < list_.items.size()) ui::poster(c, list_.items[focus_], cell(focus_), true, 1);
  c.r.pop_clip();
  const float w = grid_.cell_w();
  for (size_t i = to * cols; i < std::min((to + 2) * cols, list_.items.size()); ++i) c.images.warm(data::sized(list_.items[i].poster, w, grid_.cell_h), 50);
}

app::Outcome LibraryScreen::open_filter(size_t chip) {
  app::Outcome out;
  if (filters_.sorts.empty()) {
    ask_filters();
    out.note = "The PC hasn't sent the choices yet. Try again in a moment.";
    return out;
  }
  out.open = std::make_unique<FilterPanel>(svc_, filters_, choice_, chip, [this](const data::MovieChoice& picked) {
    if (picked == choice_) return;
    choice_ = picked;
    focus_ = top_row_ = 0;
    list_.items.clear();  // so the first of the new list is selected
    grid_.count = 0;
    scroll_.jump(0);
    loaded_ = false;
  });
  return out;
}

app::Outcome LibraryScreen::open_selected() {
  app::Outcome out;
  if (focus_ < list_.items.size()) out.open = title_page(svc_, list_.items[focus_]);
  return out;
}

app::Outcome LibraryScreen::input(ui::Ctx&, const platform::Input& in) {
  app::Outcome out;
  if (in.action == Action::Back) {
    out.close = true;
    return out;
  }
  if (!loaded_) {
    if ((in.action == Action::Ok || in.pointer_click) && !loading_) load();
    if (in.action == Action::Left) out.menu = true;
    return out;
  }
  const auto cols = static_cast<size_t>(grid_.cols);
  if (in.wheel != 0 && !list_.items.empty()) {
    on_chips_ = false;
    if (in.wheel > 0) select(focus_ >= cols ? focus_ - cols : focus_);
    else select(std::min(focus_ + cols, grid_.count - 1));
    return out;
  }
  if (in.pointer_moved || in.pointer_click) {
    for (size_t i = 0; i < kChips; ++i)
      if (chips_[i].contains(in.px, in.py)) {
        on_chips_ = true;
        chip_ = i;
        return in.pointer_click ? open_filter(i) : std::move(out);
      }
    if (in.py < kGridY) return out;
    if (const size_t i = grid_.hit(in.px, in.py + scroll_.value()); i < grid_.count) {
      const size_t row = i / cols;
      if (row < top_row_ || row >= top_row_ + kRowsShown) return out;
      on_chips_ = false;
      focus_ = i;
      if (in.pointer_click) return open_selected();
    }
    return out;
  }
  if (in.action == Action::Ok) return in.repeat ? std::move(out) : on_chips_ ? open_filter(chip_) : open_selected();
  if ((in.action == Action::ChannelDown || in.action == Action::ChannelUp) && !list_.items.empty()) {
    on_chips_ = false;
    const size_t far = kPageRows * cols;
    select(in.action == Action::ChannelDown ? std::min(focus_ + far, grid_.count - 1) : focus_ > far ? focus_ - far : 0);
    return out;
  }
  ui::Dir way{};
  if (!ui::arrow(in.action, way)) return out;
  if (on_chips_) {
    if (way == ui::Dir::Down && !list_.items.empty()) on_chips_ = false;
    const auto shown = [&](size_t i) { return chips_[i].w > 0; };
    if (way == ui::Dir::Right && chip_ + 1 < kChips) chip_ += shown(chip_ + 1) ? 1U : 2U;
    if (way == ui::Dir::Left) {
      if (chip_ > 0) chip_ -= shown(chip_ - 1) ? 1U : 2U;
      else out.menu = !in.repeat;
    }
    return out;
  }
  const size_t to = grid_.move(focus_, way);
  if (to != focus_) select(to);
  else if (way == ui::Dir::Up) on_chips_ = true;
  else if (way == ui::Dir::Left) out.menu = !in.repeat;
  return out;
}

}  // namespace features
