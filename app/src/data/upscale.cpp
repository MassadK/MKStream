#include "data/upscale.h"

#include <algorithm>

#include "data/json.h"

namespace data {
namespace {
constexpr float kComesMs = 35'000;  // the first picture, or the one after a jump
constexpr float kWaitedMs = 8'000;  // all the stops while it played, together
constexpr float kFrameMs = 100;     // no frame counts for more: another screen may have been in front
}  // namespace

Upscaled read_upscaled(std::string_view text) {
  const auto doc = json::Doc::parse(text);
  const auto r = doc.root();
  using Begin = Upscaled::Begin;
  const std::string begin = r["begin"].str();
  return {.path = r["path"].str(), .note = r["note"].str(), .width = static_cast<int>(r["width"].integer()), .height = static_cast<int>(r["height"].integer()), .from_ms = r["fromMs"].integer(),
          .begin = begin == "list" ? Begin::List : begin == "place" ? Begin::Place : begin == "seek" ? Begin::Seek : Begin::Both};
}

UpscaleWatch::Verdict UpscaleWatch::look(float now, bool waiting, bool paused) {
  const float passed = std::clamp(now - last_, 0.f, kFrameMs);
  last_ = now;
  if (!waiting) {
    came_ = true;
  } else if (paused && came_) {
    return Verdict::Fine;
  } else if (!came_) {
    if (now - moved_at_ > kComesMs) return Verdict::NeverCame;
  } else {
    waited_ += passed;
    if (waited_ > kWaitedMs) return Verdict::TooSlow;
  }
  return Verdict::Fine;
}

}  // namespace data
