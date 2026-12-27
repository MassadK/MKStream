// One smooth scroll position: the target jumps, the drawn value eases toward it (frame-rate independent).
#pragma once

namespace ui {

class Scroll {
 public:
  void set_limits(float min, float max);
  void to(float target);              // aim at a position (clamped)
  void by(float delta) { to(target_ + delta); }
  void jump(float pos);               // no easing (first layout, restoring a place)
  // Moves toward the target; true while still moving. half_life_ms: time to cover half the remaining distance.
  bool update(float dt_ms, float half_life_ms);
  float value() const { return value_; }
  float target() const { return target_; }
  float min() const { return min_; }
  float max() const { return max_; }
  bool moving() const { return value_ != target_; }

 private:
  float min_ = 0, max_ = 0, value_ = 0, target_ = 0;
};

// How far the pointer resting near a list's edge scrolls it per second: 0 outside the edge band, up to `speed`
// at the very edge. Negative = toward the start. pos: pointer coordinate, [start, end): the list's visible span.
float edge_speed(float pos, float start, float end, float band, float speed);

}  // namespace ui
