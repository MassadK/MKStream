#include "features/filter_panel.h"

#include <algorithm>

#include "app/request.h"
#include "ui/nearest.h"

namespace features {

using namespace theme;
using platform::Action;

namespace {
constexpr float kW = 660, kX = kScreenW - kW + kPanelPad, kInner = kW - 2 * kPanelPad;
constexpr float kTop = 149, kBottom = 900, kButtonsY = 934;
constexpr const char* kNames[] = {"Sort by", "Genre", "Year", "Quality", "Show"};

void flip(std::vector<std::string>& all, const std::string& value) {
  if (value.empty()) return all.clear();
  if (const auto it = std::find(all.begin(), all.end(), value); it != all.end()) all.erase(it);
  else all.push_back(value);
}
}  // namespace

FilterPanel::FilterPanel(app::Services& svc, data::MovieFilters f, data::MovieChoice choice, size_t group, std::function<void(const data::MovieChoice&)> done)
    : svc_(svc), choice_(std::move(choice)), done_(std::move(done)) {
  for (const auto& s : f.sorts) items_.push_back({kSort, s.id, s.name});
  const auto add = [&](Group g, const char* all, const std::vector<std::string>& values) {
    items_.push_back({g, "", all});
    for (const auto& v : values) items_.push_back({g, v, v == "Lower" ? "Lower than 1080p" : v});
  };
  add(kGenre, "All", f.genres);
  add(kYear, "Any", f.decades);
  if (!f.qualities.empty()) add(kQuality, "Any", f.qualities);
  items_.push_back({kWatched, "", "Everything"});
  items_.push_back({kWatched, "no", "Not watched"});
  items_.push_back({kWatched, "yes", "Watched"});
  items_.push_back({kButtons, "show", ""});
  items_.push_back({kButtons, "clear", "Clear"});
  const auto first = std::find_if(items_.begin(), items_.end(), [&](const Item& i) { return i.group == group && chosen(i); });
  focus_ = first == items_.end() ? 0 : static_cast<size_t>(first - items_.begin());
  count();
}

bool FilterPanel::chosen(const Item& i) const {
  const auto in = [&](const std::vector<std::string>& all) { return i.value.empty() ? all.empty() : std::find(all.begin(), all.end(), i.value) != all.end(); };
  switch (i.group) {
    case kSort: return choice_.sort == i.value;
    case kGenre: return in(choice_.genres);
    case kYear: return in(choice_.decades);
    case kQuality: return in(choice_.qualities);
    case kWatched: return choice_.watched == i.value;
    default: return false;
  }
}

void FilterPanel::count() {
  total_ = -1;
  app::request<data::MovieList>(svc_, alive_, {choice_.path() + "&count=1"}, data::read_movie_list, [this, asked = choice_](data::MovieList l, const std::string& problem) {
    if (problem.empty() && asked == choice_) total_ = l.total;
  });
}

void FilterPanel::lay_out(ui::Ctx& c) {
  rects_.clear();
  float x = kX, y = kTop;
  size_t group = kButtons;
  for (const auto& i : items_) {
    if (i.group == kButtons) break;
    if (i.group != group) {
      if (group != kButtons) y += group == kSort ? 22.f : 50.f + 20.f;
      group = i.group;
      heads_[group] = y;
      y += 43;
      x = kX;
    }
    if (group == kSort) {
      rects_.push_back({kX - 22, y, kInner + 44, 62});
      y += 62;
      continue;
    }
    const float w = c.text.measure({Font::SemiBold, 23, kWhite}, i.name) + 42;
    if (x + w > kX + kInner) {
      x = kX;
      y += 60;
    }
    rects_.push_back({x, y, w, 50});
    x += w + 10;
  }
  y += 50 + 12;
  scroll_.set_limits(0, std::max(0.f, y - kBottom));
  const float w = c.text.measure({Font::SemiBold, 25, kWhite}, items_[items_.size() - 2].name) + 60;
  rects_.push_back({kX, y + 34, w, 66});
  rects_.push_back({kX + w + 14, y + 34, c.text.measure({Font::SemiBold, 25, kWhite}, "Clear") + 60, 66});
}

ui::Rect FilterPanel::on_screen(size_t i) const {
  ui::Rect r = rects_[i];
  if (items_[i].group == kButtons) r.y = kButtonsY;
  else r.y -= scroll_.value();
  return r;
}

void FilterPanel::update(ui::Ctx& c) {
  items_[items_.size() - 2].name = total_ < 0 ? "Show" : total_ == 0 ? "Nothing fits" : "Show " + data::counted(choice_.kind, total_);
  lay_out(c);
  if (follow_ && items_[focus_].group != kButtons) {
    const ui::Rect& r = rects_[focus_];
    if (r.y - 60 < kTop + scroll_.target()) scroll_.to(r.y - 60 - kTop);
    if (r.y + r.h + 16 > kBottom + scroll_.target()) scroll_.to(r.y + r.h + 16 - kBottom);
  }
  scroll_.update(c.dt_ms, 55);
}

void FilterPanel::draw(ui::Ctx& c) {
  if (rects_.size() != items_.size()) return;
  ui::side_panel(c, kW, "Sort and filter");
  c.r.push_clip({kScreenW - kW, kTop - 8, kW, kBottom - kTop + 8});
  for (size_t g = 0; g < kButtons; ++g)
    if (heads_[g] > 0) c.text.draw(c.r, {Font::Regular, 23, kMuted, 35}, kX, heads_[g] - scroll_.value(), kNames[g]);
  for (size_t i = 0; i + 2 < items_.size(); ++i) {
    const ui::Rect r = on_screen(i);
    if (r.y > kBottom || r.y + r.h < kTop - 20) continue;
    if (items_[i].group == kSort) ui::panel_row(c, r, items_[i].name, "", chosen(items_[i]), i == focus_);
    else ui::pill(c, r, items_[i].name, chosen(items_[i]), i == focus_);
  }
  c.r.pop_clip();
  for (size_t i = items_.size() - 2; i < items_.size(); ++i) {
    const ui::Rect r = on_screen(i);
    ui::button(c, r.x, r.y, "", items_[i].name, i == focus_);
  }
}

app::Outcome FilterPanel::press() {
  app::Outcome out;
  const Item& i = items_[focus_];
  switch (i.group) {
    case kSort: choice_.sort = i.value; break;
    case kGenre: flip(choice_.genres, i.value); break;
    case kYear: flip(choice_.decades, i.value); break;
    case kQuality: flip(choice_.qualities, i.value); break;
    case kWatched: choice_.watched = i.value; break;
    default:
      if (i.value == "show") {
        done_(choice_);
        out.close = true;
        return out;
      }
      choice_ = data::MovieChoice{.kind = choice_.kind, .person = choice_.person};
  }
  count();
  return out;
}

app::Outcome FilterPanel::input(ui::Ctx&, const platform::Input& in) {
  app::Outcome out;
  if (rects_.size() != items_.size()) return out;
  if (in.wheel != 0) {
    follow_ = false;
    scroll_.by(in.wheel > 0 ? -120.f : 120.f);
  }
  if (in.pointer_moved || in.pointer_click) {
    for (size_t i = 0; i < items_.size(); ++i) {
      const bool button = items_[i].group == kButtons;
      if (on_screen(i).contains(in.px, in.py) && (button || (in.py > kTop && in.py < kBottom))) {
        focus_ = i;
        return in.pointer_click ? press() : std::move(out);
      }
    }
    out.close = in.pointer_click && in.px < kScreenW - kW;
    return out;
  }
  if (in.action == Action::Back) out.close = true;
  if (in.action == Action::Ok && !in.repeat) return press();
  ui::Dir way{};
  if (ui::arrow(in.action, way)) {
    follow_ = true;
    focus_ = ui::nearest(rects_, focus_, way);
  }
  return out;
}

}  // namespace features
