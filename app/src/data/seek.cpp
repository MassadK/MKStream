#include "data/seek.h"

#include <algorithm>

namespace data {

int64_t seek_step(int streak, int64_t duration_ms) {
  const int64_t step = streak <= 3 ? 10'000 : streak <= 6 ? 30'000 : streak <= 10 ? 60'000 : streak <= 15 ? 120'000 : 300'000;
  return std::max<int64_t>(10'000, std::min<int64_t>(step, duration_ms / 20));
}

int seek_streak(int streak, bool same_way, bool repeat, float gap_ms) {
  if (!same_way || streak < 1) return 1;
  return repeat || gap_ms < kHoldGapMs ? streak + 1 : 1;
}

std::string step_label(int64_t ms) {
  return ms < 60'000 ? std::to_string((ms + 500) / 1000) + " s" : std::to_string((ms + 30'000) / 60'000) + " min";
}

}  // namespace data
