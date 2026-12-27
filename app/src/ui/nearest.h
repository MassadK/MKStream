// Where an arrow goes among things that stand anywhere on the screen (panels, keyboards).
#pragma once

#include <cstddef>
#include <vector>

#include "ui/grid.h"

namespace ui {

// The nearest one that way from `from`; `from` itself when there is none.
size_t nearest(const std::vector<Rect>& all, size_t from, Dir way);
// The one under a point, else all.size().
size_t under(const std::vector<Rect>& all, float px, float py);

}  // namespace ui
