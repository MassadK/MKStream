// What every screen draws with, and the pieces screens share.
#pragma once

#include <string>
#include <string_view>

#include "data/images.h"
#include "gfx/icons.h"
#include "gfx/renderer.h"
#include "gfx/text.h"
#include "theme/theme.h"

namespace ui {

struct Ctx {
  gfx::Renderer& r;
  gfx::Text& text;
  gfx::Icons& icons;
  data::Images& images;
  float now_ms = 0;  // since start
  float dt_ms = 0;   // since the last frame
};

// The white ring around the selected thing, with a gap between them.
void focus_ring(Ctx& c, const Rect& r, float radius);

// A rounded button with an icon (may be "") and a label, `on` = selected. Returns its box.
Rect button(Ctx& c, float x, float y, std::string_view icon, std::string_view label, bool on);

// A round button over the video: an icon, or a short text when there is no such icon ("−10").
void round_button(Ctx& c, const Rect& r, std::string_view icon, std::string_view text, bool on);

// A title's artwork filling the right side of the screen and fading into the background.
void stage(Ctx& c, const gfx::Texture* art, float height);

// "21:47", its right edge at x.
void clock(Ctx& c, float right, float y, float size);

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
