#include "features/subtitle_list.h"

#include <algorithm>
#include <utility>

namespace features {

using namespace theme;
using platform::Action;

namespace {
constexpr float kW = 620, kInner = kW - 2 * kPanelPad;
constexpr float kTop = 149, kBottom = 1040, kRowH = 62, kStep = 66;
}  // namespace

SubtitleList::SubtitleList(std::vector<std::string> names, int chosen, std::function<void(int, const std::string&)> done)
    : names_(std::move(names)), chosen_(static_cast<size_t>(chosen + 1)), row_(chosen_), done_(std::move(done)) {
  names_.insert(names_.begin(), "Off");
  scroll_.set_limits(0, std::max(0.f, static_cast<float>(names_.size()) * kStep - (kBottom - kTop)));
}

ui::Rect SubtitleList::row(size_t i) const { return {kScreenW - kW + kPanelPad - 22, kTop + static_cast<float>(i) * kStep - scroll_.value(), kInner + 44, kRowH}; }

void SubtitleList::update(ui::Ctx& c) { scroll_.update(c.dt_ms, 55); }

void SubtitleList::draw(ui::Ctx& c) {
  const float x = ui::side_panel(c, kW, "Subtitles");
  if (names_.size() == 1) {
    float y = kTop;
    for (const auto& line : c.text.wrap({Font::Regular, 25, kSoft, 38}, kInner, "This video has no subtitles that MKStream can show.")) {
      c.text.draw(c.r, {Font::Regular, 25, kSoft, 38}, x, y, line);
      y += 38;
    }
    return;
  }
  c.r.push_clip({kScreenW - kW, kTop - 4, kW, kBottom - kTop + 8});
  for (size_t i = 0; i < names_.size(); ++i)
    if (const ui::Rect r = row(i); r.y < kBottom && r.y + r.h > kTop) ui::panel_row(c, r, names_[i], "", i == chosen_, i == row_);
  c.r.pop_clip();
}

app::Outcome SubtitleList::press() {
  app::Outcome out;
  out.close = true;
  if (names_.size() > 1) done_(static_cast<int>(row_) - 1, row_ ? names_[row_] : "");
  return out;
}

app::Outcome SubtitleList::input(ui::Ctx&, const platform::Input& in) {
  app::Outcome out;
  if (in.wheel != 0) {
    scroll_.by(in.wheel > 0 ? -2 * kStep : 2 * kStep);
    return out;
  }
  if (in.pointer_moved || in.pointer_click) {
    for (size_t i = 0; i < names_.size(); ++i)
      if (in.py >= kTop && in.py < kBottom && row(i).contains(in.px, in.py)) {
        row_ = i;
        return in.pointer_click ? press() : std::move(out);
      }
    out.close = in.pointer_click && in.px < kScreenW - kW;
    return out;
  }
  switch (in.action) {
    case Action::Up: row_ -= row_ > 0; break;
    case Action::Down: row_ += row_ + 1 < names_.size(); break;
    case Action::Back: out.close = true; return out;
    case Action::Ok:
      if (!in.repeat) return press();
      break;
    default: return out;
  }
  const float y = static_cast<float>(row_) * kStep;
  if (y < scroll_.target()) scroll_.to(y);
  if (y + kStep > scroll_.target() + kBottom - kTop) scroll_.to(y + kStep - (kBottom - kTop));
  return out;
}

}  // namespace features
