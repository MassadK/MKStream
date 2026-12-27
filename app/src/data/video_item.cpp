#include "data/video_item.h"

#include "data/json.h"

namespace data {

VideoItem read_video_item(std::string_view text) {
  const auto doc = json::Doc::parse(text);
  const auto r = doc.root();
  VideoItem v;
  v.title = r["title"].str();
  v.path = r["path"].str();
  v.progress = r["progress"].str();
  v.note = r["note"].str();
  v.width = static_cast<int>(r["width"].integer());
  v.height = static_cast<int>(r["height"].integer());
  v.duration_ms = r["durationMs"].integer();
  v.resume_ms = r["resumeMs"].integer();
  const auto subs = r["subtitles"];
  for (size_t i = 0; i < subs.size(); ++i) v.subtitles.push_back({subs.at(i)["path"].str(), subs.at(i)["label"].str()});
  return v;
}

}  // namespace data
