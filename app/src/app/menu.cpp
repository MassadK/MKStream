#include "app/menu.h"

#include <algorithm>
#include <string>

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
constexpr Entry kEntries[] = {
    {Section::Movies, "movies", "Movies"}, {Section::Shows, "shows", "TV shows"}, {Section::Anime, "anime", "Anime"}, {Section::Settings, "settings", "Settings"}};
constexpr size_t kCount = sizeof(kEntries) / sizeof(kEntries[0]);
constexpr float kStep = 93, kIcon = 34, kOpenW = 428;
// The servers stand at the bottom, above the version.
constexpr float kServersEnd = 1012, kServerStep = 76, kServerH = 68, kServerIcon = 46, kNumber = 24, kHeading = 46;

constexpr Color kQuiet = hex(0x8a9196);  // an icon of the closed menu

// One server is nothing to choose from.
size_t shown(const Menu::Servers& servers) { return servers.size() > 1 ? servers.size() : 0; }
float servers_top(size_t count) { return kServersEnd - static_cast<float>(count) * kServerStep; }

// The sections stand in the middle, higher when the servers need the room.
ui::Rect row(size_t i, size_t servers) {
  constexpr float kAll = kStep * static_cast<float>(kCount);
  const float top = std::min((kScreenH - kAll) / 2, servers ? servers_top(servers) - kHeading - 16 - kAll : kScreenH);
  return {24, top + (kStep - 70) / 2 + static_cast<float>(i) * kStep, 380, 70};
}
ui::Rect server_row(size_t i, size_t servers) { return {24, servers_top(servers) + static_cast<float>(i) * kServerStep, 380, kServerH}; }
}  // namespace

void Menu::open(bool leaving) {
  open_ = true;
  leaving_ = leaving;
  pointed_ = false;
  for (size_t i = 0; i < kCount; ++i)
    if (kEntries[i].section == current_) focus_ = i;
}

void Menu::draw(ui::Ctx& c, const Servers& servers) const {
  const size_t n = shown(servers);
  if (open_) {
    const Color dark = hex(0x0c0f10);
    c.r.rect({0, 0, 470, kScreenH}, dark);
    c.r.gradient({470, 0, kScreenW - 470, kScreenH}, ui::Dir::Right, {{0, dark}, {0.12f, dark.with_alpha(204)}, {0.5f, dark.with_alpha(89)}, {1, dark.with_alpha(89)}});
    ui::app_name(c, 44, 64, 46);
    if (n) c.text.draw(c.r, {Font::Regular, 22, kMuted}, 46, servers_top(n) - kHeading, "Plex servers");
  }
  for (size_t i = 0; i < kCount; ++i) {
    const auto& e = kEntries[i];
    const ui::Rect r = row(i, n);
    const bool here = e.section == current_, on = open_ && i == focus_;
    if (on) c.r.rect(r, kWhite, 22);
    const Color ink = on ? kBackground : here ? kWhite : open_ ? kSoft : kQuiet;
    c.icons.draw(c.r, e.icon, {46, r.y + (r.h - kIcon) / 2, kIcon, kIcon}, ink);
    if (open_) c.text.draw(c.r, {on || here ? Font::SemiBold : Font::Regular, 29, ink, r.h}, 110, r.y, e.name);
    else if (here) c.r.rect({-6, r.y + 21, 12, 28}, kWhite, 4);
  }
  for (size_t i = 0; i < n; ++i) draw_server(c, servers[i], i + 1, server_row(i, n), open_ && focus_ == kCount + i);
}

// A server with its number for each, the chosen one's lit; opened, the names too.
void Menu::draw_server(ui::Ctx& c, const data::PlexServer& s, size_t number, const ui::Rect& r, bool on) const {
  if (on) c.r.rect(r, kWhite, 22);
  const Color ink = on ? kBackground : s.chosen ? kWhite : open_ ? kSoft : kQuiet;
  const ui::Rect icon{63 - kServerIcon / 2, r.y + (r.h - kServerIcon) / 2, kServerIcon, kServerIcon};
  c.icons.draw(c.r, "server", icon, ink);
  const ui::Rect round{icon.x + icon.w - kNumber + 1, icon.y + icon.h - kNumber + 1, kNumber, kNumber};
  c.r.rect(round, ink, kNumber / 2);
  c.text.draw_centered(c.r, {Font::SemiBold, 18, on ? kWhite : kBackground, kNumber}, round.x + kNumber / 2, round.y, std::to_string(number));
  if (!open_) {
    if (s.chosen) c.r.rect({-6, r.y + (r.h - 28) / 2, 12, 28}, kWhite, 4);
    return;
  }
  const gfx::TextStyle name{on || s.chosen ? Font::SemiBold : Font::Regular, 27, ink, s.up ? r.h : 38};
  c.text.draw(c.r, name, 110, r.y + (s.up ? 0 : 5), s.name, s.chosen ? 232 : 276);
  if (!s.up) c.text.draw(c.r, {Font::Regular, 20, on ? kOnWhite : kMuted, 26}, 110, r.y + 38, "Not answering");
  if (s.chosen) c.icons.draw(c.r, "check", {r.x + r.w - 46, r.y + (r.h - 26) / 2, 26, 26}, ink);
}

Menu::Answer Menu::press(const Servers& servers) {
  Answer a;
  if (focus_ < kCount) a.go = kEntries[focus_].section;
  else if (servers[focus_ - kCount].chosen) close();
  else a.server = servers[focus_ - kCount];
  return a;
}

Menu::Answer Menu::input(const platform::Input& in, const Servers& servers) {
  Answer a;
  const size_t n = shown(servers), all = kCount + n;
  focus_ = std::min(focus_, all - 1);  // the list may have become shorter
  if (in.pointer_moved || in.pointer_click) {
    for (size_t i = 0; i < all; ++i)
      if ((i < kCount ? row(i, n) : server_row(i - kCount, n)).contains(in.px, in.py)) {
        focus_ = i;
        pointed_ = true;
        return in.pointer_click ? press(servers) : a;
      }
    // Moving off the menu closes it, but only for a pointer that was on it: one resting elsewhere trembles in the hand.
    if (in.px <= kOpenW) pointed_ = true;
    else if (pointed_ || in.pointer_click) close();
    return a;
  }
  switch (in.action) {
    case Action::Up: focus_ -= focus_ > 0; break;
    case Action::Down: focus_ += focus_ + 1 < all; break;
    case Action::Right: close(); break;
    case Action::Back:
      if (leaving_) a.quit = !in.repeat;
      else close();
      break;
    case Action::Ok:
      if (!in.repeat) return press(servers);
      break;
    default: break;
  }
  return a;
}

}  // namespace app
