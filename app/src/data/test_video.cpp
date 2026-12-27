#include "data/test_video.h"

#include "data/json.h"

namespace data {

TestVideo read_test_video(std::string_view text) {
  const auto doc = json::Doc::parse(text);
  const auto r = doc.root();
  TestVideo v;
  v.title = r["title"].str();
  v.about = r["about"].str();
  v.path = r["path"].str();
  v.art = r["art"].str();
  v.width = static_cast<int>(r["width"].integer());
  v.height = static_cast<int>(r["height"].integer());
  v.duration_ms = r["durationMs"].integer();
  const auto facts = r["facts"];
  for (size_t i = 0; i < facts.size(); ++i) v.facts.push_back(facts.at(i).str());
  const auto subs = r["subtitles"];
  for (size_t i = 0; i < subs.size(); ++i) v.subtitles.push_back({subs.at(i)["id"].str(), subs.at(i)["label"].str()});
  return v;
}

}  // namespace data
