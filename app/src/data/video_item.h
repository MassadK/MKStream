// A video to play, as the PC describes it: a movie, an episode, one of their extras, or the test video.
#pragma once

#include <cstdint>
#include <string>
#include <string_view>
#include <utility>
#include <vector>

#include "data/languages.h"

namespace data {

// Where subtitles come from: a file the owner put beside the video, a track inside it, or a site.
enum class SubtitleSource { File, Video, Internet };

struct SubtitleTrack {
  std::string path, label;
  bool preferred = false;  // worth turning on by itself
  SubtitleSource source = SubtitleSource::File;
  bool picture = false;  // pictures of the text, as on a disc
};

// Name and value.
using Rows = std::vector<std::pair<std::string, std::string>>;

// Subtitles a site has for the video. They join its own once the owner picks them.
struct SubtitleFind {
  std::string id, label;
  std::string site;     // "SubDL", empty when it came through Plex
  std::string release;  // which version of the video they were made for: "BluRay.x264"
  bool sure = false;    // for this very file
};
struct SubtitleFinds {
  std::vector<SubtitleFind> list;
  std::string note;  // what couldn't be searched ("" for nothing)
};

// The video's subtitles after one was picked.
struct SubtitleAdded {
  std::vector<SubtitleTrack> tracks;
  std::string chosen;  // the new one's path
};

// The episode after this one.
struct NextEpisode {
  std::string play;                // where the PC describes it as a video ("" for none)
  std::string title, line, about;  // "6. Nine Days of Light", "Season 2, 50min"
  std::string picture;
};

struct VideoItem {
  std::string title, path;
  std::string line;           // under the title: "S2 E5, The Window Across"
  std::string progress;       // where the PC is told how far it got ("" for none)
  std::string note;           // something to know before watching ("" for none)
  int width = 0, height = 0;  // 0 when the PC doesn't know: the TV's player says
  int64_t duration_ms = 0;    // the same
  int64_t resume_ms = 0;      // where it was left
  bool hdr = false;
  std::vector<SubtitleTrack> subtitles;
  Languages languages;
  std::string subtitle_search;  // where the PC finds more on the internet ("" when it can't for this one)
  Rows stats;  // the small print: "Bitrate", "58.2 Mbps"
  int64_t intro_from_ms = 0, intro_to_ms = 0;  // the opening, both 0 when Plex hasn't found it
  int64_t credits_ms = 0;                      // where the credits begin, 0 the same
  std::string upscale;      // where the PC is asked to upscale it ("" when it isn't anime)
  std::string prepare;      // where the PC is asked to convert it, as the TV can't play its picture ("" when it can)
  bool upscale_on = false;  // the owner has it turned on
  NextEpisode next;
};

// path is "" when the answer can't be read.
VideoItem read_video_item(std::string_view json);
SubtitleFinds read_subtitle_finds(std::string_view json);
SubtitleAdded read_subtitle_added(std::string_view json);
// {"stats":[["Picture sent","As it is"]]}
Rows read_rows(std::string_view json);
// Newer values take the place of those with the same names.
Rows with_newer(Rows rows, const Rows& newer);

}  // namespace data
