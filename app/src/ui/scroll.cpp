#include "ui/scroll.h"

#include <algorithm>
#include <cmath>

namespace ui {

void Scroll::set_limits(float min, float max) {
  min_ = min;
  max_ = std::max(min, max);
  target_ = std::clamp(target_, min_, max_);
  value_ = std::clamp(value_, min_, max_);
}

void Scroll::to(float target) { target_ = std::clamp(target, min_, max_); }

void Scroll::jump(float pos) {
  to(pos);
  value_ = target_;
}

bool Scroll::update(float dt_ms, float half_life_ms) {
  if (value_ == target_) return false;
  const float keep = std::exp2(-dt_ms / half_life_ms);
  value_ = target_ + (value_ - target_) * keep;
  if (std::fabs(value_ - target_) < 0.5f) value_ = target_;
  return true;
}

float edge_speed(float pos, float start, float end, float band, float speed) {
  if (pos < start || pos >= end) return 0;
  if (pos < start + band) return -speed * (1.f - (pos - start) / band);
  if (pos > end - band) return speed * (1.f - (end - pos) / band);
  return 0;
}

}  // namespace ui
