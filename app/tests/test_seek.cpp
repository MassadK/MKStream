#include "check.h"
#include "data/seek.h"

TEST("a held button moves further and further, a short video never by more than a twentieth") {
  constexpr int64_t kFilm = 2 * 3600'000;
  CHECK_EQ(data::seek_step(1, kFilm), int64_t{10'000});
  CHECK_EQ(data::seek_step(4, kFilm), int64_t{30'000});
  CHECK_EQ(data::seek_step(7, kFilm), int64_t{60'000});
  CHECK_EQ(data::seek_step(11, kFilm), int64_t{120'000});
  CHECK_EQ(data::seek_step(99, kFilm), int64_t{300'000});
  CHECK_EQ(data::seek_step(99, 20 * 60'000), int64_t{60'000});
  CHECK_EQ(data::seek_step(99, 90'000), int64_t{10'000});
}

TEST("a new press after a pause, or the other way, starts at the smallest step") {
  CHECK_EQ(data::seek_streak(5, true, true, 400), 6);
  CHECK_EQ(data::seek_streak(5, true, false, 100), 6);
  CHECK_EQ(data::seek_streak(5, true, false, 400), 1);
  CHECK_EQ(data::seek_streak(5, false, true, 100), 1);
}

TEST("steps are named in seconds, then minutes") {
  CHECK_EQ(data::step_label(30'000), std::string("30 s"));
  CHECK_EQ(data::step_label(120'000), std::string("2 min"));
}
