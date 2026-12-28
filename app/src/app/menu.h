// The menu on the left: icons only, opening to names when it is used. A new section is one line in menu.cpp. At its bottom
// are the Plex servers, when there is more than one.
#pragma once

#include <optional>
#include <vector>

#include "app/screen.h"
#include "data/plex_servers.h"

namespace app {

class Menu {
 public:
  using Servers = std::vector<data::PlexServer>;
  bool is_open() const { return open_; }
  // leaving: opened by Back, so Back again leaves the app.
  void open(bool leaving);
  void close() { open_ = false; }
  void set_current(Section s) { current_ = s; }
  Section current() const { return current_; }
  void draw(ui::Ctx& c, const Servers& servers) const;

  struct Answer {
    std::optional<Section> go;
    std::optional<data::PlexServer> server;  // another one was chosen
    bool quit = false;
  };
  Answer input(const platform::Input& in, const Servers& servers);
  // The strip the icons stand in: the pointer opens the menu there.
  static bool over_icons(float x) { return x < 124; }

 private:
  void draw_server(ui::Ctx& c, const data::PlexServer& s, size_t number, const ui::Rect& r, bool on) const;
  Answer press(const Servers& servers);
  bool open_ = false, leaving_ = false;
  bool pointed_ = false;  // the pointer has been on it since it opened
  Section current_ = Section::Movies;
  size_t focus_ = 0;  // the sections, then the servers
};

}  // namespace app
