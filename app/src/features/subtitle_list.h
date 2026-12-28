// The subtitles of the video that is playing, at the right over it: which ones to show, or none.
#pragma once

#include <functional>
#include <string>
#include <vector>

#include "app/screen.h"
#include "ui/scroll.h"

namespace features {

class SubtitleList : public app::Screen {
 public:
  // chosen: the one that is on, -1 for off. done gets the one picked and its name.
  SubtitleList(std::vector<std::string> names, int chosen, std::function<void(int, const std::string&)> done);
  const char* name() const override { return "subtitles"; }
  bool overlay() const override { return true; }
  void update(ui::Ctx& c) override;
  void draw(ui::Ctx& c) override;
  app::Outcome input(ui::Ctx& c, const platform::Input& in) override;

 private:
  ui::Rect row(size_t i) const;  // on the screen
  app::Outcome press();

  std::vector<std::string> names_;  // the first is "Off"
  size_t chosen_, row_;
  std::function<void(int, const std::string&)> done_;
  ui::Scroll scroll_;
};

}  // namespace features
