#include "ui/nearest.h"

#include <algorithm>
#include <cmath>
#include <limits>

namespace ui {

size_t nearest(const std::vector<Rect>& all, size_t from, Dir way) {
  if (from >= all.size()) return from;
  const Rect& a = all[from];
  const bool upright = way == Dir::Up || way == Dir::Down;
  size_t best = from;
  float best_far = std::numeric_limits<float>::max();
  for (size_t i = 0; i < all.size(); ++i) {
    if (i == from) continue;
    const Rect& b = all[i];
    // How far it is that way, and how far it is off to the side (nothing while they overlap).
    float ahead = 0, aside = 0, centre = 0;
    if (upright) {
      ahead = way == Dir::Down ? b.y - (a.y + a.h) : a.y - (b.y + b.h);
      aside = std::max({0.f, b.x - (a.x + a.w), a.x - (b.x + b.w)});
      centre = std::fabs(b.x - a.x);
    } else {
      ahead = way == Dir::Right ? b.x - (a.x + a.w) : a.x - (b.x + b.w);
      aside = std::max({0.f, b.y - (a.y + a.h), a.y - (b.y + b.h)});
      centre = std::fabs(b.y - a.y);
      if (aside > 0) continue;  // left and right stay in the line
    }
    if (ahead < -1) continue;
    const float far = ahead * 4 + aside * 2 + centre * 0.1f;
    if (far < best_far) best = i, best_far = far;
  }
  return best;
}

size_t under(const std::vector<Rect>& all, float px, float py) {
  for (size_t i = 0; i < all.size(); ++i)
    if (all[i].contains(px, py)) return i;
  return all.size();
}

}  // namespace ui
