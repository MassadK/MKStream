// The app's own pictures (PNG files in assets/).
#pragma once

#include <string>

#include "gfx/renderer.h"

namespace gfx {

// A PNG as an RGBA texture ({} when missing).
Texture load_png(const std::string& path);

// The uv of the part of a w×h picture that fills a box of aspect box_w/box_h (CSS object-fit: cover).
// align_x: 0 left, 0.5 centre, 1 right (object-position).
Rect cover_uv(int w, int h, float box_w, float box_h, float align_x = 0.5f);

}  // namespace gfx
