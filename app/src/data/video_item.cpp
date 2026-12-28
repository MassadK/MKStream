#include "data/video_item.h"

#include "data/json.h"

namespace data {

VideoItem read_video_item(std::string_view text) {
  const auto doc = json::Doc::parse(text);
  const auto r = doc.root();
  VideoItem v;
  v.title = r["title"].str();
  v.path = r["path"].str();
  v.line = r["line"].str();
  v.progress = r["progress"].str();
  v.note = r["note"].str();
  v.width = static_cast<int>(r["width"].integer());
  v.height = static_cast<int>(r["height"].integer());
  v.duration_ms = r["durationMs"].integer();
  v.resume_ms = r["resumeMs"].integer();
  const auto subs = r["subtitles"];
  for (size_t i = 0; i < subs.size(); ++i) {
    const auto s = subs.at(i);
    const std::string from = s["source"].str();
    v.subtitles.push_back({s["path"].str(), s["label"].str(), s["preferred"].boolean(), from == "video" ? SubtitleSource::Video : from == "internet" ? SubtitleSource::Internet : SubtitleSource::File, s["picture"].boolean()});
  }
  v.hdr = r["hdr"].boolean();
  const auto stats = r["stats"];
  for (size_t i = 0; i < stats.size(); ++i) v.stats.emplace_back(stats.at(i).at(0).str(), stats.at(i).at(1).str());
  v.intro_from_ms = r["intro"]["fromMs"].integer();
  v.intro_to_ms = r["intro"]["toMs"].integer();
  v.credits_ms = r["creditsMs"].integer();
  v.upscale = r["upscale"]["ask"].str();
  v.upscale_on = r["upscale"]["on"].boolean();
  const auto n = r["next"];
  v.next = {n["play"].str(), n["title"].str(), n["line"].str(), n["about"].str(), n["picture"].str()};
  return v;
}

}  // namespace data
