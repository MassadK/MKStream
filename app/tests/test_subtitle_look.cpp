#include "check.h"
#include "data/subtitle_look.h"
#include "data/video_item.h"

TEST("a colour's code is read and written") {
  CHECK(data::color_of("#ffd84A") == theme::hex(0xffd84a));
  CHECK(data::color_of("12ab9f") == theme::hex(0x12ab9f));
  CHECK(!data::color_of("#ffd84"));
  CHECK(!data::color_of("#ffd8zz"));
  CHECK(!data::color_of(""));
  CHECK_EQ(data::color_code(theme::hex(0xffd84a)), std::string("#FFD84A"));
}

TEST("a colour found by eye has the same code after going through the bars") {
  for (const uint32_t rgb : {0xffffffu, 0x000000u, 0xff0000u, 0xffd84au, 0x9be8a0u, 0x9fd0ffu, 0x12ab9fu, 0xc04080u}) CHECK_EQ(data::color_code(data::to_color(data::to_hsv(theme::hex(rgb)))), data::color_code(theme::hex(rgb)));
  CHECK(data::to_color({360, 1, 1}) == theme::hex(0xff0000));
}

TEST("the look of subtitles comes back as it was sent, and HDR has its own brightness") {
  auto look = data::read_subtitle_look(R"({"color":"#ffd84a","own":"","brightness":100,"hdrBrightness":50,"font":"classic","search":"arabic"})");
  CHECK(!look.own);
  CHECK(look.font == data::SubtitleFont::Classic);
  CHECK(look.ink(false) == theme::hex(0xffd84a));
  CHECK(look.ink(true) == theme::hex(0x806c25));
  look.own = theme::hex(0x12ab9f);
  look.shown_brightness(false) = 85;
  CHECK_EQ(data::to_json(look), std::string(R"({"color":"#ffd84a","own":"#12ab9f","brightness":85,"hdrBrightness":50,"font":"classic","search":"arabic"})"));
  CHECK_EQ(data::to_json(data::read_subtitle_look(data::to_json(look))), data::to_json(look));
  CHECK(data::read_subtitle_look("broken").color == theme::kWhite);
}

TEST("what the internet has for a video is read, and the one that was added") {
  const auto f = data::read_subtitle_finds(R"({"found":[{"id":"7","label":"Arabic","site":"S","release":"BluRay","sure":true},{"id":"8","label":"English"}],"note":"x"})");
  CHECK(f.list.size() == 2 && f.list[0].sure && !f.list[1].sure);
  CHECK_EQ(f.list[0].id + f.list[0].label + f.list[0].site + f.list[0].release + f.note, std::string("7ArabicSBluRayx"));
  const auto a = data::read_subtitle_added(R"({"subtitles":[{"path":"/s/1","label":"Arabic","source":"internet"}],"chosen":"/s/1"})");
  CHECK(a.tracks.size() == 1 && a.tracks[0].path == a.chosen && a.tracks[0].source == data::SubtitleSource::Internet);
  CHECK(data::read_subtitle_finds("broken").list.empty() && data::read_subtitle_added("broken").chosen.empty());
}

TEST("the languages spoken in a video are read, and none when there is nothing to choose") {
  const auto v = data::read_video_item(R"({"languages":{"now":"Japanese","all":["English","Japanese"]}})");
  CHECK(v.languages.now == "Japanese" && v.languages.all.size() == 2);
  CHECK(data::read_video_item(R"({"languages":null})").languages.all.empty());
}

TEST("a video says where its subtitles come from, and its small print") {
  const auto v = data::read_video_item(R"({"hdr":true,"subtitles":[{"label":"Arabic","source":"internet"},{"label":"English","source":"video","picture":true},{"label":"French"}],"stats":[["Bitrate","58.2 Mbps"]]})");
  CHECK(v.hdr);
  CHECK(v.subtitles[0].source == data::SubtitleSource::Internet);
  CHECK(v.subtitles[1].source == data::SubtitleSource::Video && v.subtitles[1].picture);
  CHECK(v.subtitles[2].source == data::SubtitleSource::File);
  CHECK_EQ(v.stats[0].first + v.stats[0].second, std::string("Bitrate58.2 Mbps"));
  std::string all;
  for (const auto& [name, value] : data::with_newer({{"A", "1"}, {"B", "2"}, {"C", "3"}, {"D", "4"}}, data::read_rows(R"({"stats":[["B","5"],["C","6"],["E","7"]]})"))) all += name + value;
  CHECK_EQ(all, std::string("A1B5C6E7D4"));
}
