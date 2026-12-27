#include "features/movie_details.h"

#include "app/request.h"
#include "features/match.h"

namespace features {

using namespace theme;
using platform::Action;

namespace {
constexpr float kW = 700, kInner = kW - 2 * kPanelPad;
constexpr float kBottom = 1030;
ui::Rect row(int i) { return {kScreenW - kW + kPanelPad - 22, 149 + static_cast<float>(i) * 66, kInner + 44, 62}; }
}  // namespace

void MovieDetails::draw(ui::Ctx& c) {
  const float x = ui::side_panel(c, kW, page_.card.title);
  ui::panel_row(c, row(0), page_.card.watched ? "Mark as not watched" : "Mark as watched", "", page_.card.watched, row_ == 0);
  ui::panel_row(c, row(1), "Fix match", "Wrong movie?", false, row_ == 1);
  float y = row(1).y + 62 + 26;
  const auto put = [&](const gfx::TextStyle& st, const std::string& text, float after) {
    if (text.empty()) return;
    const auto lines = c.text.wrap(st, kInner, text);
    for (size_t i = 0; i < lines.size() && y + st.line_height <= kBottom; ++i, y += st.line_height) {
      const bool cut = i + 1 < lines.size() && y + 2 * st.line_height > kBottom;
      c.text.draw(c.r, st, x, y, cut ? lines[i] + "…" : lines[i], kInner);
    }
    y += after;
  };
  for (const auto& s : page_.scores) put({Font::Medium, 24, kWhite, 37}, s, 0);
  if (!page_.scores.empty()) y += 16;
  std::string line = page_.age;
  for (const auto& g : page_.genres) line += (line.empty() ? "" : ", ") + g;
  put({Font::Regular, 23, kMuted, 35}, line, 16);
  put({Font::Medium, 25, kWhite, 38}, page_.tagline, 12);
  put({Font::Regular, 24, kSoft, 37}, page_.summary, 0);
}

app::Outcome MovieDetails::press() {
  app::Outcome out;
  if (row_ == 0) {
    const bool on = !page_.card.watched;
    app::tell(svc_, "/api/movies/" + page_.card.id + "/watched", on ? "{\"watched\":true}" : "{\"watched\":false}");
    out.note = on ? "Marked as watched" : "Marked as not watched";
    out.close = true;
    return out;
  }
  out.close = true;
  out.open = std::make_unique<MatchPanel>(svc_, page_.card, page_.file_name);
  return out;
}

app::Outcome MovieDetails::input(ui::Ctx&, const platform::Input& in) {
  app::Outcome out;
  if (in.pointer_moved || in.pointer_click) {
    for (int i = 0; i < 2; ++i)
      if (row(i).contains(in.px, in.py)) {
        row_ = i;
        return in.pointer_click ? press() : std::move(out);
      }
    out.close = in.pointer_click && in.px < kScreenW - kW;
    return out;
  }
  switch (in.action) {
    case Action::Up: row_ = 0; break;
    case Action::Down: row_ = 1; break;
    case Action::Back: out.close = true; break;
    case Action::Ok:
      if (!in.repeat) return press();
      break;
    default: break;
  }
  return out;
}

}  // namespace features
