// Subtitles as timed lines, as the PC sends them.
#pragma once

#include <cstdint>
#include <string>
#include <string_view>
#include <vector>

namespace data {

struct Cue {
  int64_t start = 0, end = 0;  // ms
  std::string text;            // '\n' between lines
};

// {"cues":[{"s":ms,"e":ms,"t":"text"}]} in order of start. Empty when it can't be read.
std::vector<Cue> read_cues(std::string_view json);

// The text to show at `ms` ("" for none). Cues that overlap are shown together, the earlier one on top.
std::string text_at(const std::vector<Cue>& cues, int64_t ms);

}  // namespace data
