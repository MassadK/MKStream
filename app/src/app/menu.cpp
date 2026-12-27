#include "app/menu.h"

#include "theme/theme.h"

namespace app {

using namespace theme;
using platform::Action;

namespace {
struct Entry {
  Section section;
  const char* icon;
  const char* name;
};
constexpr Entry kEntries[] = {{Section::Movies, "movies", "Movies"}, {Section::Settings, "settings", "Settings"}};
constexpr int kCount = sizeof(kEntries) / sizeof(kEntries[0]);
constexpr float kStep = 93, kIcon = 34, kOpenW = 428;
constexpr float kTop = (kScreenH - kStep * kCount) / 2 + (kStep - 70) / 2;

ui::Rect row(int i) { return {24, kTop + static_cast<float>(i) * kStep, 380, 70}; }
}  // namespace

void Menu::open(bool leaving) {
  open_ = true;
  leaving_ = leaving;
  for (int i = 0; i < kCount; ++i)
    if (kEntries[i].section == current_) focus_ = i;
}

void Menu::draw(ui::Ctx& c) const {
  if (open_) {
    const Color dark = hex(0x0c0f10);
    c.r.rect({0, 0, 470, kScreenH}, dark);
    c.r.gradient({470, 0, kScreenW - 470, kScreenH}, ui::Dir::Right, {{0, dark}, {0.12f, dark.with_alpha(204)}, {0.5f, dark.with_alpha(89)}, {1, dark.with_alpha(89)}});
    c.r.rect({40, 63, 46, 46}, kWhite, 13);
    c.icons.draw(c.r, "play", {51, 74, 24, 24}, kBackground);
    c.text.draw(c.r, {Font::SemiBold, 34, kWhite, 46}, 102, 63, "MKStream");
    if (leaving_) c.text.draw(c.r, {Font::Regular, 23, kMuted}, 46, 980, "Press Back again to leave");
  }
  for (int i = 0; i < kCount; ++i) {
    const auto& e = kEntries[i];
    const ui::Rect r = row(i);
    const bool here = e.section == current_, on = open_ && i == focus_;
    if (on) c.r.rect(r, kWhite, 22);
    const Color ink = on ? kBackground : here ? kWhite : open_ ? kSoft : hex(0x8a9196);
    c.icons.draw(c.r, e.icon, {46, r.y + (r.h - kIcon) / 2, kIcon, kIcon}, ink);
    if (open_) c.text.draw(c.r, {on || here ? Font::SemiBold : Font::Regular, 29, ink, r.h}, 110, r.y, e.name);
    else if (here) c.r.rect({-6, r.y + 21, 12, 28}, kWhite, 4);
  }
}

Menu::Answer Menu::input(const platform::Input& in) {
  Answer a;
  if (in.pointer_moved || in.pointer_click) {
    for (int i = 0; i < kCount; ++i)
      if (row(i).contains(in.px, in.py)) {
        focus_ = i;
        if (in.pointer_click) a.go = kEntries[i].section;
        return a;
      }
    if (in.px > kOpenW) close();
    return a;
  }
  switch (in.action) {
    case Action::Up: focus_ = focus_ > 0 ? focus_ - 1 : 0; break;
    case Action::Down: focus_ = focus_ + 1 < kCount ? focus_ + 1 : focus_; break;
    case Action::Right: close(); break;
    case Action::Back:
      if (leaving_) a.quit = !in.repeat;
      else close();
      break;
    case Action::Ok:
      if (!in.repeat) a.go = kEntries[focus_].section;
      break;
    default: break;
  }
  return a;
}

}  // namespace app
