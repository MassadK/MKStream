#include "check.h"
#include "data/picture_size.h"

TEST("a picture's asked size comes from its address") {
  int w = 0, h = 0;
  data::asked_size("/api/picture?p=%2Flibrary%2Fmetadata%2F1%2Fart%2F2&w=314&h=211", w, h);
  CHECK_EQ(w, 314);
  CHECK_EQ(h, 211);
  data::asked_size("/x?p=aw=9", w, h);
  CHECK_EQ(w, 0);
}

TEST("a whole 4K picture is decoded at an eighth, never bigger than needed") {
  const std::vector<data::Scale> f = {{2, 1}, {1, 1}, {1, 2}, {1, 4}, {1, 8}};
  const auto s = data::pick_scale(3840, 2160, 314, 211, f);
  CHECK_EQ(s.num, 1);
  CHECK_EQ(s.denom, 8);  // 480 x 270, still at least 314 x 211
  const auto t = data::pick_scale(400, 300, 314, 211, f);
  CHECK_EQ(t.denom, 1);  // half would be too small
}

TEST("a picture still over twice the size asked is shrunk") {
  int w = 1000, h = 800;
  std::vector<uint8_t> px(static_cast<size_t>(w * h * 3), 200);
  CHECK(data::shrink_rgb(px, w, h, 314, 211));
  CHECK(w <= 628 || h <= 422);
  CHECK_EQ(px.size(), static_cast<size_t>(w * h * 3));
  CHECK_EQ(static_cast<int>(px[0]), 200);
  int w2 = 320, h2 = 220;
  std::vector<uint8_t> small(static_cast<size_t>(w2 * h2 * 3));
  CHECK(!data::shrink_rgb(small, w2, h2, 314, 211));
  int w3 = 5000, h3 = 100;  // no size asked: only the 2048 cap
  std::vector<uint8_t> wide(static_cast<size_t>(w3 * h3 * 3));
  CHECK(data::shrink_rgb(wide, w3, h3, 0, 0));
  CHECK(w3 <= 2048);
}
