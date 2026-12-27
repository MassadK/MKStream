#include "ui/strip.h"

#include <algorithm>
#include <cmath>

namespace ui {

void Strip::set_count(size_t n) {
  count_ = n;
  scroll_.set_limits(0, static_cast<float>(n > shown ? n - shown : 0) * (w + gap));
  focus_ = n ? std::min(focus_, n - 1) : 0;
  follow();
}

void Strip::select(size_t i) {
  if (i >= count_) return;
  focus_ = i;
  follow();
}

bool Strip::step(int way) {
  if (way < 0 ? focus_ == 0 : focus_ + 1 >= count_) return false;
  select(way < 0 ? focus_ - 1 : focus_ + 1);
  return true;
}

void Strip::page(int way) {
  if (!more(way)) return;
  first_ = way < 0 ? first_ - std::min(first_, shown) : std::min(first_ + shown, count_ - shown);
  focus_ = std::clamp(focus_, first_, first_ + shown - 1);
  scroll_.to(static_cast<float>(first_) * (w + gap));
}

void Strip::follow() {
  if (count_ <= shown) first_ = 0;
  else first_ = std::min(first_, count_ - shown);
  if (focus_ < first_) first_ = focus_;
  if (focus_ >= first_ + shown) first_ = focus_ + 1 - shown;
  scroll_.to(static_cast<float>(first_) * (w + gap));
}

void Strip::visible(size_t& from, size_t& to) const {
  const float step = w + gap;
  if (count_ == 0 || step <= 0) {
    from = to = 0;
    return;
  }
  from = std::min(count_, static_cast<size_t>(std::max(0.f, std::floor(scroll_.value() / step))));
  to = std::min(count_, static_cast<size_t>(std::ceil(scroll_.value() / step)) + shown);
}

size_t Strip::hit(float px, float py, float y) const {
  size_t from = 0, to = 0;
  visible(from, to);
  for (size_t i = from; i < to; ++i)
    if (rect(i, y).contains(px, py)) return i;
  return count_;
}

}  // namespace ui
