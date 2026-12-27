// How far one press of left or right moves through a video.
#pragma once

#include <cstdint>
#include <string>

namespace data {

// `streak` counts presses in a row one way, from 1. 10 s, then 30 s, 1, 2, 5 min; never more than a twentieth of the
// video (but at least 10 s).
int64_t seek_step(int streak, int64_t duration_ms);
// The streak after one more press: it grows only while the button is held (the TV's key repeats, or fresh presses
// closer together than kHoldGapMs). A press after a pause, or the other way, starts again at 1.
inline constexpr float kHoldGapMs = 150;
int seek_streak(int streak, bool same_way, bool repeat, float gap_ms);
// "10 s", "2 min".
std::string step_label(int64_t ms);

}  // namespace data
