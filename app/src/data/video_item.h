// A video to play, as the PC describes it: a movie, one of its extras, or the test video.
#pragma once

#include <cstdint>
#include <string>
#include <string_view>
#include <vector>

namespace data {

struct SubtitleTrack {
  std::string path, label;
};

struct VideoItem {
  std::string title, path;
  std::string progress;       // where the PC is told how far it got ("" for none)
  std::string note;           // something to know before watching ("" for none)
  int width = 0, height = 0;  // 0 when the PC doesn't know: the TV's player says
  int64_t duration_ms = 0;    // the same
  int64_t resume_ms = 0;      // where it was left
  std::vector<SubtitleTrack> subtitles;
};

// path is "" when the answer can't be read.
VideoItem read_video_item(std::string_view json);

}  // namespace data
