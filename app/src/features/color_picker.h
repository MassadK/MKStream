// A colour of the owner's own, in the panel at the right: two bars to find it by eye, and keys for its code ("#FFD84A").
#pragma once

#include <functional>
#include <string>
#include <vector>

#include "app/screen.h"
#include "data/subtitle_look.h"

namespace features {

class ColorPicker : public app::Screen {
 public:
  // changed: told at once of every new colour, so what it is for shows it.
  ColorPicker(float width, theme::Color color, std::function<void(theme::Color)> changed);
  const char* name() const override { return "color"; }
  bool overlay() const override { return true; }
  void draw(ui::Ctx& c) override;
  app::Outcome input(ui::Ctx& c, const platform::Input& in) override;

 private:
  void type(char digit);
  void set(theme::Color c);
  void slide(int way);                 // on a bar
  void slide_to(float share);          // the same with the pointer
  void mixed();                        // a bar moved: the code follows
  app::Outcome press();
  void draw_bar(ui::Ctx& c, size_t which, const char* name, float share) const;

  float width_;
  std::function<void(theme::Color)> changed_;
  data::Hsv mix_;
  std::string code_;                   // what is typed, up to six
  bool fresh_ = true;                  // the next key begins a new code
  std::vector<ui::Rect> spots_;        // the two bars, the sixteen keys, Delete, Done
  size_t focus_ = 0;
};

}  // namespace features
