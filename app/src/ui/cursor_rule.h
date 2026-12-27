// When the Magic Remote's cursor is shown. An arrow key hides it at once; it comes back when the pointer really moves
// again: kCursorWakePx from where it was when it went, since holding the remote to press a key can wake or jitter the
// pointer by itself. A click always brings it back. The TV's own "shown"/"hidden" keys keep the state true.
#pragma once

#include <cmath>

namespace ui {

constexpr float kCursorWakePx = 24;

class CursorRule {
 public:
  // Each returns true when the cursor's visibility should change now (then shown() says to what).
  bool arrow() {
    if (!shown_) return false;
    shown_ = false;
    hid_at_known_ = false;
    return true;
  }
  bool moved(float x, float y) {
    if (shown_) {
      x_ = x, y_ = y;
      return false;
    }
    if (!hid_at_known_) {  // the first report after an arrow: where the pointer is now
      x_ = x, y_ = y;
      hid_at_known_ = true;
      return false;
    }
    if (std::hypot(x - x_, y - y_) <= kCursorWakePx) return false;
    x_ = x, y_ = y;
    shown_ = true;
    return true;
  }
  bool clicked() {
    if (shown_) return false;
    shown_ = true;
    return true;
  }
  // The TV showed or hid it by itself (no call needed, only the state).
  void tv_shown(bool on) {
    shown_ = on;
    hid_at_known_ = false;
  }
  bool shown() const { return shown_; }

 private:
  bool shown_ = true;
  bool hid_at_known_ = false;
  float x_ = 0, y_ = 0;
};

}  // namespace ui
