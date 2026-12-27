#include "check.h"
#include "data/cues.h"

TEST("cues are read and the right one shows at each moment") {
  const auto cues = data::read_cues(R"({"cues":[{"s":1000,"e":2000,"t":"one"},{"s":1500,"e":3000,"t":"two"},{"s":4000,"e":4000,"t":"never"},{"s":5000,"e":6000,"t":"مرحبا"}]})");
  CHECK_EQ(cues.size(), static_cast<size_t>(3));
  CHECK_EQ(data::text_at(cues, 999), std::string());
  CHECK_EQ(data::text_at(cues, 1000), std::string("one"));
  CHECK_EQ(data::text_at(cues, 1700), std::string("one\ntwo"));
  CHECK_EQ(data::text_at(cues, 2000), std::string("two"));
  CHECK_EQ(data::text_at(cues, 5999), std::string("مرحبا"));
  CHECK_EQ(data::text_at(cues, 6000), std::string());
}

TEST("an answer that isn't cues gives none") {
  CHECK(data::read_cues("").empty());
  CHECK(data::read_cues("{\"error\":\"x\"}").empty());
}
