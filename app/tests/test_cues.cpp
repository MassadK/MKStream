#include "check.h"
#include "data/cues.h"

TEST("cues are read and the right one shows at each moment") {
  const auto [cues, done] = data::read_cues(R"({"cues":[{"s":1000,"e":2000,"t":"one"},{"s":1500,"e":3000,"t":"two"},{"s":4000,"e":4000,"t":"never"},{"s":5000,"e":6000,"t":"مرحبا"}]})");
  CHECK(done);
  CHECK_EQ(cues.size(), static_cast<size_t>(3));
  CHECK_EQ(data::text_at(cues, 999), std::string());
  CHECK_EQ(data::text_at(cues, 1000), std::string("one"));
  CHECK_EQ(data::text_at(cues, 1700), std::string("one\ntwo"));
  CHECK_EQ(data::text_at(cues, 2000), std::string("two"));
  CHECK_EQ(data::text_at(cues, 5999), std::string("مرحبا"));
  CHECK_EQ(data::text_at(cues, 6000), std::string());
}

TEST("a long line stays under many short ones, and the same text shows once") {
  std::vector<data::Cue> cues{{0, 100'000, "sign", -1}};
  for (int i = 0; i < 50; ++i) cues.push_back({1000 + i * 100, 1090 + i * 100, "short", -1});
  cues.push_back({10'000, 12'000, "layered", -1});
  cues.push_back({10'000, 12'000, "layered", -1});
  CHECK_EQ(data::text_at(cues, 9000), std::string("sign"));
  CHECK_EQ(data::text_at(cues, 11'000), std::string("sign\nlayered"));
}

TEST("an answer that isn't cues gives none") {
  CHECK(data::read_cues("").list.empty());
  CHECK(data::read_cues("{\"error\":\"x\"}").list.empty());
}

TEST("subtitles that are pictures: the one to show, and the next two") {
  const auto [cues, done] = data::read_cues(R"({"done":false,"cues":[{"s":1000,"e":2000,"n":0},{"s":2000,"e":3000,"n":1},{"s":5000,"e":6000,"n":2}]})");
  CHECK(!done);
  CHECK_EQ(data::pictures_at(cues, 500).now, -1);
  CHECK_EQ(data::pictures_at(cues, 500).next[1], 1);
  CHECK_EQ(data::pictures_at(cues, 2000).now, 1);
  CHECK_EQ(data::pictures_at(cues, 4000).now, -1);
  CHECK_EQ(data::pictures_at(cues, 5500).now, 2);
  CHECK_EQ(data::pictures_at(cues, 5500).next[0], -1);
  CHECK_EQ(data::text_at(cues, 1500), std::string());
}
