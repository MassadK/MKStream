// Whether a playing picture stands still. LG's player can freeze and still say it plays: only what it holds ahead of the
// picture ("bufferRange", its beginning in whole seconds, a few lines a second) stops moving, or isn't told any more.
#pragma once

#include <algorithm>
#include <cstdint>

namespace data {

class Standstill {
 public:
  // Another video, nothing known of it.
  void clear() { *this = {}; }
  // It was paused, moved, waited or went on: counted anew from here.
  void stirred(uint64_t now) {
    since_ = now;
    empty_ = 0;
  }
  // It should have something ahead of the picture while it plays. With nothing, for a while, only the sound goes on.
  void ahead(int64_t seconds, uint64_t now) {
    if (seconds > 0) empty_ = 0;
    else if (empty_ == 0) empty_ = now;
  }
  // What it holds begins here, in seconds.
  void begins(int64_t second, uint64_t now) {
    if (second == at_) return;
    at_ = second;
    since_ = now;
  }
  // For how long it hasn't moved, 0 until the player has told where it is.
  uint64_t lasts(uint64_t now) const {
    if (at_ <= 0) return 0;
    const uint64_t from = empty_ > 0 ? std::min(empty_, since_) : since_;
    return now > from ? now - from : 0;
  }

 private:
  int64_t at_ = 0;
  uint64_t since_ = 0, empty_ = 0;
};

}  // namespace data
