// Typing with the remote: a keyboard on the screen, for a name to search.
#pragma once

#include <functional>
#include <string>
#include <vector>

#include "app/screen.h"

namespace features {

class Keyboard : public app::Screen {
 public:
  // done gets the text when Search is pressed; Back closes without it.
  Keyboard(std::string title, std::string text, std::function<void(const std::string&)> done);
  const char* name() const override { return "keyboard"; }
  bool overlay() const override { return true; }
  void draw(ui::Ctx& c) override;
  app::Outcome input(ui::Ctx& c, const platform::Input& in) override;

 private:
  app::Outcome press();
  std::string title_, text_;
  std::function<void(const std::string&)> done_;
  std::vector<ui::Rect> keys_;  // the letters, then Space, Delete, Clear, Search
  size_t focus_ = 10;
};

}  // namespace features
