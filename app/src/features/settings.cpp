#include "features/settings.h"

#include <utility>

#include "app/request.h"
#include "features/libraries.h"
#include "features/player.h"
#include "features/service_menu.h"

namespace features {

using namespace theme;
using platform::Action;

namespace {
enum Row { kLibraries, kPlex, kService, kTestVideo, kRows };
constexpr const char* kText[kRows][2] = {
    {"Libraries", "Which of your Plex libraries MKStream shows, and which are anime"},
    {"Plex sign-in", "Sign in again, or with another Plex account"},
    {"LG service menu", "In Start and Ez Adjust"},
    {"Test video", "Checks picture, sound and Arabic subtitles without Plex"},
};
ui::Rect box(int i) { return {kContentX, 216 + static_cast<float>(i) * 132, kContentW, 116}; }
}  // namespace

void SettingsScreen::draw(ui::Ctx& c) {
  ui::clock(c, kContentRight, 36, 25);
  c.text.draw(c.r, {Font::SemiBold, 64, kWhite}, kContentX - 3, 66, "Settings");
  for (int i = 0; i < kRows; ++i) {
    const ui::Rect r = box(i);
    const bool on = i == row_;
    c.r.rect(r, on ? kWhite : hex(0x1b1f21), 26);
    c.text.draw(c.r, {Font::SemiBold, 27, on ? kBackground : kWhite, 38}, r.x + 34, r.y + 20, kText[i][0]);
    c.text.draw(c.r, {Font::Regular, 23, on ? kOnWhite : kMuted, 34}, r.x + 34, r.y + 60, kText[i][1]);
    c.icons.draw(c.r, "right", {r.x + r.w - 60, r.y + 45, 26, 26}, on ? kBackground : kMuted);
  }
}

app::Outcome SettingsScreen::press() {
  app::Outcome out;
  if (row_ == kLibraries) out.open = std::make_unique<LibrariesScreen>(svc_, false);
  if (row_ == kPlex) out.go = app::Section::SignIn;
  if (row_ == kService) out.open = std::make_unique<ServiceMenuScreen>(svc_, false);
  if (row_ == kTestVideo)
    app::request<data::VideoItem>(svc_, alive_, {"/api/test-video"}, data::read_video_item, [this](data::VideoItem v, const std::string& problem) {
      if (problem.empty()) video_ = std::move(v);
      problem_ = problem;
    });
  return out;
}

app::Outcome SettingsScreen::poll() {
  app::Outcome out;
  out.note = std::exchange(problem_, "");
  if (video_) out.open = std::make_unique<PlayerScreen>(svc_, *std::exchange(video_, std::nullopt), 0);
  return out;
}

app::Outcome SettingsScreen::input(ui::Ctx&, const platform::Input& in) {
  app::Outcome out;
  if (in.pointer_moved || in.pointer_click) {
    for (int i = 0; i < kRows; ++i)
      if (box(i).contains(in.px, in.py)) {
        row_ = i;
        if (in.pointer_click) return press();
      }
    return out;
  }
  switch (in.action) {
    case Action::Up: row_ = row_ > 0 ? row_ - 1 : 0; break;
    case Action::Down: row_ = row_ + 1 < kRows ? row_ + 1 : row_; break;
    case Action::Left: out.menu = true; break;
    case Action::Back: out.leave = true; break;
    case Action::Ok:
      if (!in.repeat) return press();
      break;
    default: break;
  }
  return out;
}

}  // namespace features
