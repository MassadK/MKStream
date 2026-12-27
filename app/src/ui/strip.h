// A sideways row of same-sized things, a whole number of them on view: where each is, and how the row moves so the
// selected one is always in full view. Pure arithmetic; the screen draws the things.
#pragma once

#include <cstddef>

#include "ui/grid.h"
#include "ui/scroll.h"

namespace ui {

class Strip {
 public:
  float x = 0, w = 0, h = 0, gap = 0;  // the first one's left edge, and one's size
  size_t shown = 1;                    // how many fit

  void set_count(size_t n);
  size_t count() const { return count_; }
  size_t focus() const { return focus_; }
  void select(size_t i);
  // One to the left or right. False at the end (the screen decides what that means).
  bool step(int way);
  // A whole view further, for the pointer.
  void page(int way);
  bool more(int way) const { return way < 0 ? first_ > 0 : first_ + shown < count_; }
  void update(float dt_ms) { scroll_.update(dt_ms, 55); }
  Rect rect(size_t i, float y) const { return {x + static_cast<float>(i) * (w + gap) - scroll_.value(), y, w, h}; }
  // Those that may be seen now, moving ones included: [from, to).
  void visible(size_t& from, size_t& to) const;
  // The one under a point when the row's top is at y, else count().
  size_t hit(float px, float py, float y) const;
  float right() const { return x + static_cast<float>(shown) * (w + gap) - gap; }

 private:
  void follow();
  size_t count_ = 0, focus_ = 0, first_ = 0;
  Scroll scroll_;
};

}  // namespace ui
