// The one video this version plays, as the PC describes it (/api/test-video).
#pragma once

#include <cstdint>
#include <string>
#include <string_view>
#include <vector>

namespace data {

struct SubtitleTrack {
  std::string id, label;
};

struct TestVideo {
  std::string title, about, path, art;
  std::vector<std::string> facts;
  int width = 0, height = 0;  // 0 when the PC doesn't know: the TV's player says
  int64_t duration_ms = 0;    // the same
  std::vector<SubtitleTrack> subtitles;
};

// title is "" when the answer can't be read.
TestVideo read_test_video(std::string_view json);

}  // namespace data
