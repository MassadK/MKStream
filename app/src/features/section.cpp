#include "features/section.h"

#include <algorithm>
#include <map>
#include <utility>

#include "app/request.h"
#include "features/library.h"
#include "features/title.h"

namespace features {

using namespace theme;
using platform::Action;

namespace {
constexpr float kRowsY = 478, kPostersDy = 62, kRowStep = 540;
constexpr float kAllH = 54, kAllPad = 24, kAllIcon = 26;
}  // namespace

float SectionScreen::row_y(size_t row) const { return kRowsY + static_cast<float>(row) * kRowStep - rows_scroll_.value(); }

void SectionScreen::load() {
  loading_ = true;
  // In order: after the place in a video that was just left reached the PC.
  app::request<data::MovieRows>(svc_, alive_, {std::string(words_.api) + "/rows", "", true}, data::read_movie_rows,
                                [this](data::MovieRows fresh, const std::string& problem) {
                                  loading_ = false;
                                  problem_ = problem;
                                  if (problem.empty()) take(std::move(fresh));
                                });
}

void SectionScreen::take(data::MovieRows fresh) {
  const auto* was = on_all_ ? nullptr : selected();
  const std::string id = was ? was->id : "", row_title = was ? data_.rows[row_].title : "";
  std::map<std::string, ui::Strip> old;
  for (size_t r = 0; r < strips_.size(); ++r) old.emplace(data_.rows[r].title, strips_[r]);
  data_ = std::move(fresh);
  strips_.clear();
  for (size_t r = 0; r < data_.rows.size(); ++r) {
    // A row that went or came leaves the others where they were.
    const auto kept = old.find(data_.rows[r].title);
    strips_.push_back(kept != old.end() ? kept->second : ui::poster_strip(1.5f));
    strips_[r].set_count(data_.rows[r].items.size());
  }
  rows_scroll_.set_limits(0, data_.rows.empty() ? 0 : static_cast<float>(data_.rows.size() - 1) * kRowStep);
  // The title it was on may have moved: found again, in its row first.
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
  if (data_.rows.empty()) on_all_ = true;
  else if (!loaded_) on_all_ = false;
  if (!loaded_ || (on_all_ && !data_.rows.empty())) head_ = data_.rows.empty() ? data::MovieCard{} : data_.rows[0].items[0];
  loaded_ = true;
}

void SectionScreen::go_to_row(size_t row) {
  row_ = row;
  rows_scroll_.to(static_cast<float>(row) * kRowStep);
}

const data::MovieCard* SectionScreen::selected() const {
  if (row_ >= data_.rows.size()) return nullptr;
  const auto& items = data_.rows[row_].items;
  const size_t i = strips_[row_].focus();
  return i < items.size() ? &items[i] : nullptr;
}

void SectionScreen::update(ui::Ctx& c) {
  rows_scroll_.update(c.dt_ms, 55);
  for (auto& s : strips_) s.update(c.dt_ms);
  if (const auto* m = on_all_ ? nullptr : selected(); m) head_ = *m;
  backdrop_.show(head_.art);
}

void SectionScreen::draw(ui::Ctx& c) {
  backdrop_.draw(c);
  ui::clock(c, kContentRight, 36, 25);
  // Only the main screen shows the version.
  if (kind_ == data::Kind::Movies) c.text.draw(c.r, {Font::Regular, 20, kFaint}, 28, 1034, "v" MKS_VERSION);
  if (!head_.id.empty()) ui::movie_head(c, head_);
  if (!loaded_ || data_.total == 0) {
    c.text.draw(c.r, {Font::SemiBold, 64, kWhite}, kContentX - 3, 66, words_.name);
    const std::string text = !problem_.empty() ? problem_ + " Press OK to try again." : !loaded_ ? words_.getting : words_.nothing;
    c.text.draw(c.r, {Font::Regular, 27, kMuted}, kContentX, 180, text, kContentW);
    return;
  }
  // The next one's name shows below, its posters wait outside the screen.
  c.r.push_clip({0, kRowsY - 6, kScreenW, kScreenH - kRowsY + 6});
  for (size_t r = 0; r < data_.rows.size(); ++r) {
    const float y = row_y(r);
    if (y > kScreenH || y + kRowStep < kRowsY) continue;
    ui::heading(c, kContentX, y - 6, data_.rows[r].title, data_.rows[r].note);
    if (y + kPostersDy > kScreenH) continue;
    ui::poster_row(c, data_.rows[r].items, strips_[r], y + kPostersDy, !on_all_ && r == row_, r == row_ ? 1 : 2);
    ui::strip_arrows(c, strips_[r], y + kPostersDy);
  }
  c.r.pop_clip();
  draw_all_button(c);
}

void SectionScreen::draw_all_button(ui::Ctx& c) {
  const gfx::TextStyle st{on_all_ ? Font::SemiBold : Font::Medium, 25, on_all_ ? kBackground : kSoft, kAllH};
  const float w = c.text.measure(st, words_.all) + 2 * kAllPad + 10 + kAllIcon;
  // Quiet, its words end where the page does; selected, the white shape does.
  all_ = {kContentRight - w + (on_all_ ? 0 : kAllPad - 8), kRowsY - 12, w, kAllH};
  if (on_all_) c.r.rect(all_, kWhite, kAllH / 2);
  c.text.draw(c.r, st, all_.x + kAllPad, all_.y, words_.all);
  c.icons.draw(c.r, "right", {all_.x + w - kAllPad - kAllIcon + 4, all_.y + (kAllH - kAllIcon) / 2, kAllIcon, kAllIcon}, st.color);
}

app::Outcome SectionScreen::open_all() {
  app::Outcome out;
  out.open = std::make_unique<LibraryScreen>(svc_, data::MovieChoice{.kind = kind_}, "");
  return out;
}

app::Outcome SectionScreen::open_selected() {
  app::Outcome out;
  if (const auto* m = selected()) out.open = title_page(svc_, *m);
  return out;
}

app::Outcome SectionScreen::input(ui::Ctx&, const platform::Input& in) {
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
    on_all_ = false;
    return out;
  }
  if (in.pointer_moved || in.pointer_click) {
    if (all_.contains(in.px, in.py)) {
      on_all_ = true;
      return in.pointer_click ? open_all() : std::move(out);
    }
    if (row_ >= strips_.size()) return out;
    auto& strip = strips_[row_];
    const float y = row_y(row_) + kPostersDy;
    if (const size_t i = strip.hit(in.px, in.py, y); i < strip.count()) {
      on_all_ = false;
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
      if (on_all_) on_all_ = data_.rows.empty();
      else if (!strips_[row_].step(-1)) out.menu = !in.repeat;
      break;
    case Action::Right:
      if (!on_all_) strips_[row_].step(1);
      break;
    case Action::Up:
      if (on_all_) break;
      if (row_ > 0) go_to_row(row_ - 1);
      else on_all_ = true;
      break;
    case Action::Down:
      if (on_all_) on_all_ = data_.rows.empty();
      else if (row_ + 1 < data_.rows.size()) go_to_row(row_ + 1);
      break;
    case Action::Back:
      // From further down, first back to the top.
      if (row_ > 0) go_to_row(0);
      else out.leave = true;
      break;
    case Action::Ok:
      if (!in.repeat) return on_all_ ? open_all() : open_selected();
      break;
    default: break;
  }
  return out;
}

}  // namespace features
