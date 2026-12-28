// What every screen draws with, and the pieces screens share.
#pragma once

#include <string>
#include <string_view>

#include "data/images.h"
#include "gfx/icons.h"
#include "gfx/renderer.h"
#include "gfx/text.h"
#include "platform/input.h"
#include "theme/theme.h"

namespace ui {

// Which way an arrow key points. False for any other key.
bool arrow(platform::Action a, Dir& way);

struct Ctx {
  gfx::Renderer& r;
  gfx::Text& text;
  gfx::Icons& icons;
  data::Images& images;
  float now_ms = 0;  // since start
  float dt_ms = 0;   // since the last frame
};

// The MKStream name in its own colours, h high, its left edge at x. Returns its width.
float app_name(Ctx& c, float x, float y, float h);
constexpr float app_name_width(float h) { return h * 660 / 102; }

// The white ring around the selected thing, with a gap between them.
void focus_ring(Ctx& c, const Rect& r, float radius);

// A rounded button with an icon and a label (either may be ""), `on` = selected. Returns its box.
Rect button(Ctx& c, float x, float y, std::string_view icon, std::string_view label, bool on);

// The same shape with a switch in it: lit when `set`. Returns its box.
Rect switch_button(Ctx& c, float x, float y, std::string_view label, bool set, bool on);

// A round button over the video: an icon, or a short text when there is no such icon ("−10").
void round_button(Ctx& c, const Rect& r, std::string_view icon, std::string_view text, bool on);

// A dark panel filling the right side, w wide, over whatever is there. Returns where its content starts (x).
float side_panel(Ctx& c, float w, std::string_view title);

// A line in a panel: a tick when chosen, the name, a word at the right. `on` = selected.
void panel_row(Ctx& c, const Rect& r, std::string_view name, std::string_view note, bool chosen, bool on);

// A rounded choice ("Drama"): `chosen` is filled, `on` = selected.
void pill(Ctx& c, const Rect& r, std::string_view name, bool chosen, bool on, float size = 23);

// A switch, 74 x 42, its left edge at x.
void toggle(Ctx& c, float x, float y, bool set, bool on_white);

// A row's heading with a quieter word after it.
void heading(Ctx& c, float x, float y, std::string_view title, std::string_view note);

// "21:47", its right edge at x.
void clock(Ctx& c, float right, float y, float size);

// Subtitles that are a picture, in the same place.
void subtitle_picture(Ctx& c, const gfx::Texture& t, float bottom);

// Subtitles centred on the screen, the last line's bottom at `bottom`. Dark outline, readable over any picture.
void subtitle(Ctx& c, std::string_view text, float bottom);

// A short message at the top centre, fading over its last 300 ms.
class Toast {
 public:
  void show(std::string text, float now_ms, float for_ms = 5000) {
    text_ = std::move(text);
    until_ = now_ms + for_ms;
  }
  void draw(Ctx& c);

 private:
  std::string text_;
  float until_ = 0;
};

}  // namespace ui
