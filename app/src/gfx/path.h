// A shape's outline the way SVG writes it (M, L, Q, C, A, Z), flattened into points in screen pixels as it is built;
// the renderer fills or strokes the result (gfx::Renderer::fill/stroke).
#pragma once

#include <vector>

#include "ui/grid.h"

namespace gfx {

struct Pt {
  float x = 0, y = 0;
};

class Path {
 public:
  // Points given to the commands are drawn at (x * scale + dx, y * scale + dy).
  explicit Path(float scale = 1, float dx = 0, float dy = 0) : scale_(scale), dx_(dx), dy_(dy) {}
  // Also turned by `turn_deg` around (ox, oy) in the path's own units first (SVG's rotate(deg ox oy) on a group).
  Path(float scale, float dx, float dy, float turn_deg, float ox, float oy);

  Path& move(float x, float y);
  Path& line(float x, float y);
  Path& quad(float cx, float cy, float x, float y);
  Path& cubic(float c1x, float c1y, float c2x, float c2y, float x, float y);
  // SVG's elliptical arc to (x, y): radii, the ellipse's turn (degrees), large-arc and sweep flags.
  Path& arc(float rx, float ry, float turn_deg, bool large, bool sweep, float x, float y);
  Path& close();
  // A whole ellipse as its own closed outline.
  Path& ellipse(float cx, float cy, float rx, float ry);

  // Every outline (a move starts a new one), in screen pixels.
  const std::vector<std::vector<Pt>>& contours() const { return contours_; }
  bool closed(size_t i) const { return i < closed_.size() && closed_[i]; }
  ui::Rect bounds() const;
  bool empty() const;

 private:
  Pt at(float x, float y) const {
    if (turned_) {
      const float rx = x - ox_, ry = y - oy_;
      x = ox_ + rx * cos_ - ry * sin_;
      y = oy_ + rx * sin_ + ry * cos_;
    }
    return {x * scale_ + dx_, y * scale_ + dy_};
  }
  std::vector<Pt>& current();
  // How many straight pieces a curve this long (in pixels) needs to look smooth.
  static int pieces(float length_px);

  float scale_, dx_, dy_;
  bool turned_ = false;
  float cos_ = 1, sin_ = 0, ox_ = 0, oy_ = 0;
  Pt last_{};       // the pen, in the path's own units
  Pt start_{};      // where the outline began (Z returns there)
  std::vector<std::vector<Pt>> contours_;
  std::vector<bool> closed_;
  bool open_ = false;
};

// The area of a closed outline (positive when it runs clockwise on screen, y down).
float signed_area(const std::vector<Pt>& pts);

}  // namespace gfx
