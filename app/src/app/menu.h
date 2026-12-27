// The menu on the left: icons only, opening to names when it is used. A new section is one line in menu.cpp.
#pragma once

#include <optional>

#include "app/screen.h"

namespace app {

class Menu {
 public:
  bool is_open() const { return open_; }
  // leaving: opened by Back, so Back again leaves the app.
  void open(bool leaving);
  void close() { open_ = false; }
  void set_current(Section s) { current_ = s; }
  void draw(ui::Ctx& c) const;

  struct Answer {
    std::optional<Section> go;
    bool quit = false;
  };
  Answer input(const platform::Input& in);
  // The strip the icons stand in: the pointer opens the menu there.
  static bool over_icons(float x) { return x < 124; }

 private:
  bool open_ = false, leaving_ = false;
  Section current_ = Section::Movies;
  int focus_ = 0;
};

}  // namespace app
