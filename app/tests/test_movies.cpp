#include "check.h"
#include "data/movies.h"

TEST("a movie list from the PC") {
  const auto l = data::read_movie_list(R"({"total":2,"items":[{"id":"7","title":"One","year":"2021","rating":"7.7","facts":["Drama","2021"],"poster":"/pic/7/poster?v=1","watched":true,"progress":0.5},{}]})");
  CHECK_EQ(l.total, 2);
  CHECK_EQ(l.items.size(), size_t{2});
  CHECK_EQ(l.items[0].title, std::string("One"));
  CHECK_EQ(l.items[0].facts.size(), size_t{2});
  CHECK(l.items[0].watched);
  CHECK_NEAR(l.items[0].progress, 0.5, 1e-6);
  CHECK(data::read_movie_list("broken").items.empty());
}

TEST("a movie page keeps its pairs, and no collection is an empty one") {
  const auto p = data::read_movie_page(R"({"id":"7","title":"One","resumeMs":5000,"file":[["Picture","4K"]],"cast":[{"id":"actor:3","name":"A"}],"collection":null})");
  CHECK_EQ(p.card.id, std::string("7"));
  CHECK_EQ(p.resume_ms, int64_t{5000});
  CHECK_EQ(p.file[0].second, std::string("4K"));
  CHECK_EQ(p.cast[0].id, std::string("actor:3"));
  CHECK(p.collection.items.empty());
}

TEST("what the full list is asked for") {
  CHECK_EQ(data::MovieChoice{}.path(), std::string("/api/movies?sort=new"));
  data::MovieChoice c;
  c.genres = {"Sci-Fi", "Drama"};
  c.watched = "no";
  CHECK_EQ(c.path(), std::string("/api/movies?sort=new&genre=Sci-Fi%7CDrama&watched=no"));
}

TEST("the chosen libraries go back to the PC") {
  auto all = data::read_libraries(R"({"libraries":[{"key":"1","name":"Movies","type":"movie","count":3,"shown":true},{"key":"3","name":"Anime","type":"show","shown":true,"anime":true},{"key":"4","name":"Other","type":"movie"}]})");
  CHECK(all[1].series);
  CHECK_EQ(data::libraries_choice(all), std::string(R"({"shown":["1","3"],"anime":["3"]})"));
}

TEST("numbers and picture sizes") {
  CHECK_EQ(data::count_text(7), std::string("7"));
  CHECK_EQ(data::count_text(1284), std::string("1,284"));
  CHECK_EQ(data::count_text(1234567), std::string("1,234,567"));
  CHECK_EQ(data::sized("/pic/1/art?v=2", 222.9f, 334), std::string("/pic/1/art?v=2&w=223&h=334"));
  CHECK_EQ(data::sized("", 1, 1), std::string(""));
}
