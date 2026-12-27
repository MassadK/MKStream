#include "ui/grid.h"

#include <algorithm>
#include <cmath>

namespace ui {

Rect GridLayout::cell(size_t i) const {
  const auto c = static_cast<size_t>(cols);
  const float w = cell_w();
  return {x + static_cast<float>(i % c) * (w + gap_x), row_y(i / c), w, cell_h};
}

void GridLayout::visible_rows(float top, float bottom, size_t& first, size_t& last) const {
  const size_t n = rows();
  const float step = cell_h + gap_y;
  if (n == 0 || step <= 0 || bottom <= y) {
    first = last = 0;
    return;
  }
  const float from = std::max(0.f, std::floor((top - y) / step));
  first = std::min(n, static_cast<size_t>(from));
  const float to = std::ceil((bottom - y) / step);
  last = std::min(n, static_cast<size_t>(std::max(0.f, to)));
  if (last < first) last = first;
}

size_t GridLayout::hit(float cx, float cy) const {
  if (count == 0 || cx < x || cy < y) return count;
  const float w = cell_w();
  const auto col = static_cast<size_t>((cx - x) / (w + gap_x));
  const auto row = static_cast<size_t>((cy - y) / (cell_h + gap_y));
  if (col >= static_cast<size_t>(cols)) return count;
  const size_t i = row * static_cast<size_t>(cols) + col;
  if (i >= count) return count;
  const Rect r = cell(i);
  return r.contains(cx, cy) ? i : count;
}

size_t GridLayout::move(size_t from, Dir d) const {
  if (count == 0) return 0;
  const auto c = static_cast<size_t>(cols);
  switch (d) {
    case Dir::Left:
      return from % c == 0 ? from : from - 1;
    case Dir::Right:
      return (from % c == c - 1 || from + 1 >= count) ? from : from + 1;
    case Dir::Up:
      return from < c ? from : from - c;
    case Dir::Down:
      if (from + c < count) return from + c;
      // The last row is short: from the row above it, Down lands on its last cell.
      return from / c + 1 < rows() ? count - 1 : from;
  }
  return from;
}

}  // namespace ui
