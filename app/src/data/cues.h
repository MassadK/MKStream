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
  int picture = -1;            // instead of text: its number, to ask the PC for
};

struct Cues {
  std::vector<Cue> list;  // in order of start
  bool done = true;       // false: the PC is still finding more
};

// {"done":true,"cues":[{"s":ms,"e":ms,"t":"text"},{"s":ms,"e":ms,"n":number}]}. Empty when it can't be read.
Cues read_cues(std::string_view json);

// The text to show at `ms` ("" for none). Cues that overlap are shown together, the earlier one on top.
std::string text_at(const std::vector<Cue>& cues, int64_t ms);

// The number of the picture to show at `ms` (-1 for none), and those of the next two, to have them ready.
struct Pictures {
  int now = -1, next[2] = {-1, -1};
};
Pictures pictures_at(const std::vector<Cue>& cues, int64_t ms);

}  // namespace data
