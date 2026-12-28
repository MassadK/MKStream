#include "data/video_item.h"

#include "data/json.h"

namespace data {
namespace {

std::vector<SubtitleTrack> read_tracks(json::Value subs) {
  std::vector<SubtitleTrack> all;
  for (size_t i = 0; i < subs.size(); ++i) {
    const auto s = subs.at(i);
    const std::string from = s["source"].str();
    all.push_back({s["path"].str(), s["label"].str(), s["preferred"].boolean(), from == "video" ? SubtitleSource::Video : from == "internet" ? SubtitleSource::Internet : SubtitleSource::File, s["picture"].boolean()});
  }
  return all;
}

}  // namespace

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
  v.subtitles = read_tracks(r["subtitles"]);
  v.languages = read_languages(r["languages"]);
  v.subtitle_search = r["subtitleSearch"].str();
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

SubtitleFinds read_subtitle_finds(std::string_view text) {
  const auto doc = json::Doc::parse(text);
  SubtitleFinds f;
  f.note = doc.root()["note"].str();
  const auto found = doc.root()["found"];
  for (size_t i = 0; i < found.size(); ++i) f.list.push_back({found.at(i)["id"].str(), found.at(i)["label"].str(), found.at(i)["site"].str(), found.at(i)["release"].str(), found.at(i)["sure"].boolean()});
  return f;
}

SubtitleAdded read_subtitle_added(std::string_view text) {
  const auto doc = json::Doc::parse(text);
  return {read_tracks(doc.root()["subtitles"]), doc.root()["chosen"].str()};
}

}  // namespace data
