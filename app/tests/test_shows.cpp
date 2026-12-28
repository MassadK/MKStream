#include "check.h"
#include "data/shows.h"
#include "data/video_item.h"

TEST("a show's page: seasons, episodes, and where the next one is") {
  const auto p = data::read_show_page(R"({"id":"7","series":true,"title":"One","seen":1,"total":3,"next":{"id":"12","label":"Resume S2 E1","resume":true},
    "seasons":[{"id":"1","name":"Season 1","episodes":[{"id":"10","watched":true},{"id":"11"}]},{"id":"2","name":"Season 2","episodes":[{"id":"12","title":"1. A","length":"5min left","progress":0.5}]}]})");
  CHECK(p.card.series);
  CHECK_EQ(p.next_label, std::string("Resume S2 E1"));
  size_t s = 0, e = 9;
  CHECK(p.find("12", s, e));
  CHECK_EQ(s, size_t{1});
  CHECK_EQ(e, size_t{0});
  CHECK(!p.find("99", s, e));
  CHECK(!p.seasons[0].watched());
  CHECK(data::read_show_page("broken").seasons.empty());
}

TEST("the switches a page has, and why one can't be changed") {
  const auto p = data::read_show_page(R"({"id":"7","trueHd":null,"dolbyVision":{"on":true,"why":"Only this picture.","wait":true}})");
  CHECK(!p.true_hd.there);
  CHECK(p.dolby_vision.there && p.dolby_vision.on && p.dolby_vision.wait);
  CHECK_EQ(p.dolby_vision.why, std::string("Only this picture."));
}

TEST("a video says where its opening and credits are, and what comes after") {
  const auto v = data::read_video_item(R"({"title":"One","path":"/media/episode/1","line":"S1 E1, A","intro":{"fromMs":4000,"toMs":20000},"creditsMs":90000,"next":{"play":"/api/episodes/2/play","title":"2. B"}})");
  CHECK_EQ(v.intro_to_ms, int64_t{20000});
  CHECK_EQ(v.credits_ms, int64_t{90000});
  CHECK_EQ(v.next.play, std::string("/api/episodes/2/play"));
  const auto last = data::read_video_item(R"({"title":"One","path":"/x","intro":null,"next":null})");
  CHECK(last.next.play.empty());
  CHECK_EQ(last.intro_to_ms, int64_t{0});
}

TEST("each section asks its own place on the PC") {
  data::MovieChoice c{.kind = data::Kind::Anime};
  CHECK_EQ(c.path(), std::string("/api/anime?sort=new"));
  CHECK_EQ(data::counted(data::Kind::Shows, 1), std::string("1 show"));
  CHECK_EQ(data::counted(data::Kind::Movies, 1284), std::string("1,284 movies"));
}
