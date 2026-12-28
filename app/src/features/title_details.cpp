#include "features/title_details.h"

#include "app/request.h"
#include "features/match.h"

namespace features {

using namespace theme;
using platform::Action;

namespace {
constexpr float kW = 700, kInner = kW - 2 * kPanelPad;
constexpr float kBottom = 1030;
ui::Rect row(size_t i) { return {kScreenW - kW + kPanelPad - 22, 149 + static_cast<float>(i) * 66, kInner + 44, 62}; }
}  // namespace

void TitleDetails::draw(ui::Ctx& c) {
  const float x = ui::side_panel(c, kW, page_.card.title);
  for (size_t i = 0; i < changes_.size(); ++i) ui::panel_row(c, row(i), changes_[i].name, "", changes_[i].chosen, row_ == i);
  const size_t match = changes_.size();
  ui::panel_row(c, row(match), "Fix match", page_.card.series ? "Wrong show?" : "Wrong movie?", false, row_ == match);
  float y = row(match).y + 62 + 26;
  const auto put = [&](const gfx::TextStyle& st, const std::string& text, float after) {
    if (text.empty()) return;
    const auto lines = c.text.wrap(st, kInner, text);
    for (size_t i = 0; i < lines.size() && y + st.line_height <= kBottom; ++i, y += st.line_height) {
      const bool cut = i + 1 < lines.size() && y + 2 * st.line_height > kBottom;
      c.text.draw(c.r, st, x, y, cut ? lines[i] + "…" : lines[i], kInner);
    }
    y += after;
  };
  std::string line = page_.age;
  for (const auto& g : page_.genres) line += (line.empty() ? "" : ", ") + g;
  put({Font::Regular, 23, kMuted, 35}, line, 16);
  put({Font::Medium, 25, kWhite, 38}, page_.tagline, 12);
  put({Font::Regular, 24, kSoft, 37}, page_.summary, 0);
}

app::Outcome TitleDetails::press() {
  app::Outcome out;
  out.close = true;
  if (row_ < changes_.size()) {
    const auto& change = changes_[row_];
    app::tell(svc_, change.path, change.body);
    out.note = change.said;
  } else {
    out.open = std::make_unique<MatchPanel>(svc_, page_.card, page_.file_name);
  }
  return out;
}

app::Outcome TitleDetails::input(ui::Ctx&, const platform::Input& in) {
  app::Outcome out;
  if (in.pointer_moved || in.pointer_click) {
    for (size_t i = 0; i < rows(); ++i)
      if (row(i).contains(in.px, in.py)) {
        row_ = i;
        return in.pointer_click ? press() : std::move(out);
      }
    out.close = in.pointer_click && in.px < kScreenW - kW;
    return out;
  }
  switch (in.action) {
    case Action::Up: row_ -= row_ > 0; break;
    case Action::Down: row_ += row_ + 1 < rows(); break;
    case Action::Back: out.close = true; break;
    case Action::Ok:
      if (!in.repeat) return press();
      break;
    default: break;
  }
  return out;
}

}  // namespace features
