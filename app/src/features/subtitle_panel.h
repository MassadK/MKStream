// The subtitles of the video that is playing, at the right over it: where the ones on the screen come from, which ones to
// show, and their colour, brightness and font. The video stays bright beside it, so every change is seen at once.
#pragma once

#include <functional>
#include <string>
#include <vector>

#include "app/screen.h"
#include "data/subtitle_look.h"
#include "data/video_item.h"
#include "ui/scroll.h"

namespace features {

class SubtitlePanel : public app::Screen {
 public:
  static constexpr float kW = 620;

  // What it shows and changes. It belongs to the player, whose video may go on to the next episode meanwhile.
  struct Subject {
    std::function<const std::vector<data::SubtitleTrack>&()> tracks;
    std::function<int()> chosen;       // -1 for off
    std::function<void(int)> choose;
    std::function<bool()> hdr;
    data::SubtitleLook& look;
  };
  explicit SubtitlePanel(Subject subject);
  const char* name() const override { return "subtitles"; }
  bool overlay() const override { return true; }
  void update(ui::Ctx& c) override;
  void draw(ui::Ctx& c) override;
  app::Outcome input(ui::Ctx& c, const platform::Input& in) override;
  void back_on_top() override { picking_ = false; }

 private:
  enum class Part { List, Colors, Brightness, Fonts };
  size_t rows() const { return subject_.tracks().empty() ? 0 : subject_.tracks().size() + 1; }  // the last is "Off"
  ui::Rect row(size_t i) const;  // on the screen
  size_t color_shown() const;    // which swatch is the colour in use
  app::Outcome press();
  void move(int down);
  void sideways(int way);
  void set_brightness(int percent);
  void keep_in_view();
  bool point(float x, float y);  // selects what is there

  void draw_source(ui::Ctx& c) const;
  void draw_list(ui::Ctx& c) const;
  void draw_colors(ui::Ctx& c) const;
  void draw_brightness(ui::Ctx& c) const;
  void draw_fonts(ui::Ctx& c) const;

  Subject subject_;
  Part part_ = Part::List;
  size_t row_ = 0, color_ = 0, font_ = 0;
  bool picking_ = false;  // the colour picker is open in its place
  ui::Scroll scroll_;
};

}  // namespace features
