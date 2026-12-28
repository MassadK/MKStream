#include "features/language_panel.h"

#include <algorithm>
#include <utility>

#include "ui/draw.h"

namespace features {

using namespace theme;
using platform::Action;

namespace {
constexpr float kW = 620, kTop = 150, kBottom = kScreenH - 60, kStep = 74, kOut = 22;
}  // namespace

LanguagePanel::LanguagePanel(data::Languages languages, bool dim, std::function<void(const std::string&)> choose) : languages_(std::move(languages)), dim_(dim), choose_(std::move(choose)) {
  scroll_.set_limits(0, std::max(0.f, static_cast<float>(languages_.all.size()) * kStep - (kBottom - kTop)));
  const auto now = std::ranges::find(languages_.all, languages_.now);
  select(now == languages_.all.end() ? 0 : static_cast<size_t>(now - languages_.all.begin()));
  scroll_.jump(scroll_.target());
}

ui::Rect LanguagePanel::row(size_t i) const { return {kScreenW - kW + kPanelPad - kOut, kTop + static_cast<float>(i) * kStep - scroll_.value(), kW - 2 * kPanelPad + 2 * kOut, kStep - 6}; }

void LanguagePanel::select(size_t i) {
  row_ = i;
  const float y = static_cast<float>(i) * kStep;
  if (y < scroll_.target()) scroll_.to(y);
  if (y + kStep > scroll_.target() + kBottom - kTop) scroll_.to(y + kStep - (kBottom - kTop));
}

void LanguagePanel::update(ui::Ctx& c) { scroll_.update(c.dt_ms, 55); }

void LanguagePanel::draw(ui::Ctx& c) {
  ui::side_panel(c, kW, "Spoken language", dim_);
  c.r.push_clip({kScreenW - kW, kTop, kW, kBottom - kTop});
  for (size_t i = 0; i < languages_.all.size(); ++i)
    if (const ui::Rect r = row(i); r.y < kBottom && r.y + r.h > kTop) ui::panel_row(c, r, languages_.all[i], "", languages_.all[i] == languages_.now, i == row_);
  c.r.pop_clip();
}

app::Outcome LanguagePanel::press() {
  app::Outcome out;
  out.close = true;
  if (row_ < languages_.all.size() && languages_.all[row_] != languages_.now) choose_(languages_.all[row_]);
  return out;
}

app::Outcome LanguagePanel::input(ui::Ctx&, const platform::Input& in) {
  app::Outcome out;
  if (in.wheel != 0) {
    scroll_.by(in.wheel > 0 ? -2 * kStep : 2 * kStep);
    return out;
  }
  if (in.pointer_moved || in.pointer_click) {
    if (in.py >= kTop && in.py < kBottom)
      for (size_t i = 0; i < languages_.all.size(); ++i)
        if (row(i).contains(in.px, in.py)) {
          row_ = i;
          return in.pointer_click ? press() : std::move(out);
        }
    out.close = in.pointer_click && in.px < kScreenW - kW;
    return out;
  }
  switch (in.action) {
    case Action::Up:
      if (row_ > 0) select(row_ - 1);
      break;
    case Action::Down:
      if (row_ + 1 < languages_.all.size()) select(row_ + 1);
      break;
    case Action::Back: out.close = true; break;
    case Action::Ok:
      if (!in.repeat) return press();
      break;
    default: break;
  }
  return out;
}

}  // namespace features
