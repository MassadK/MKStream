// A grid of same-sized cells (the library's All titles): where each cell is, which rows are on screen, and where
// focus goes on each arrow. Pure arithmetic: no per-item objects, so 4,000 titles cost what 40 do.
#pragma once

#include <cstddef>

namespace ui {

struct Rect {
  float x = 0, y = 0, w = 0, h = 0;
  bool contains(float px, float py) const { return px >= x && px < x + w && py >= y && py < y + h; }
};

enum class Dir { Up, Down, Left, Right };

struct GridLayout {
  size_t count = 0;
  int cols = 1;
  float x = 0, y = 0;        // top-left of the first cell, in content coordinates
  float width = 0;           // the grid's width; cells share it like CSS repeat(cols, minmax(0, 1fr))
  float gap_x = 0, gap_y = 0;
  float cell_h = 0;          // the whole cell: picture + text lines

  float cell_w() const { return (width - gap_x * static_cast<float>(cols - 1)) / static_cast<float>(cols); }
  size_t rows() const { return (count + static_cast<size_t>(cols) - 1) / static_cast<size_t>(cols); }
  float row_y(size_t row) const { return y + static_cast<float>(row) * (cell_h + gap_y); }
  float height() const { return rows() ? row_y(rows() - 1) + cell_h - y : 0; }
  Rect cell(size_t i) const;
  // The rows touching [top, bottom) in content coordinates (first, one past last).
  void visible_rows(float top, float bottom, size_t& first, size_t& last) const;
  // The cell under a content point, or count when none.
  size_t hit(float cx, float cy) const;
  // Where focus goes from `from`; `from` itself when the grid has no cell that way (the caller moves on).
  size_t move(size_t from, Dir d) const;
};

}  // namespace ui
