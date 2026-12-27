#include "check.h"
#include "ui/nearest.h"
#include "ui/strip.h"

namespace {
ui::Strip strip(size_t count) {
  ui::Strip s;
  s.x = 100;
  s.w = 50;
  s.h = 80;
  s.gap = 10;
  s.shown = 3;
  s.set_count(count);
  return s;
}
}  // namespace

TEST("a strip moves only when the selected one would leave it") {
  auto s = strip(5);
  CHECK(!s.step(-1));
  s.step(1), s.step(1);
  CHECK(!s.more(-1));
  s.step(1);
  s.update(10'000);
  CHECK(s.more(-1) && s.more(1));
  CHECK_NEAR(s.rect(3, 0).x, 220, 0.1);  // the third place
  CHECK_NEAR(s.rect(1, 0).x, 100, 0.1);
  s.step(1);
  CHECK(!s.step(1));
  CHECK(!s.more(1));
}

TEST("a strip turns by whole views and stops at the end") {
  auto s = strip(5);
  s.page(1);
  s.update(10'000);
  CHECK_EQ(s.focus(), size_t{2});
  CHECK(!s.more(1));
  CHECK_EQ(s.hit(105, 10, 0), size_t{2});
  CHECK_EQ(s.hit(155, 10, 0), size_t{5});  // between two
  s.page(-1);
  CHECK(!s.more(-1));
}

TEST("a strip that got shorter keeps a selected one") {
  auto s = strip(9);
  s.select(8);
  s.set_count(2);
  CHECK_EQ(s.focus(), size_t{1});
  CHECK(!s.more(-1) && !s.more(1));
  s.set_count(0);
  size_t from = 1, to = 1;
  s.visible(from, to);
  CHECK_EQ(to, size_t{0});
}

TEST("arrows go to the nearest thing that way") {
  const std::vector<ui::Rect> r = {{0, 0, 100, 50}, {110, 0, 60, 50}, {0, 60, 40, 50}, {50, 60, 200, 50}, {0, 200, 300, 60}};
  CHECK_EQ(ui::nearest(r, 0, ui::Dir::Right), size_t{1});
  CHECK_EQ(ui::nearest(r, 1, ui::Dir::Right), size_t{1});
  CHECK_EQ(ui::nearest(r, 1, ui::Dir::Down), size_t{3});
  CHECK_EQ(ui::nearest(r, 0, ui::Dir::Down), size_t{2});
  CHECK_EQ(ui::nearest(r, 3, ui::Dir::Down), size_t{4});
  CHECK_EQ(ui::nearest(r, 4, ui::Dir::Up), size_t{2});
  CHECK_EQ(ui::under(r, 60, 70), size_t{3});
}
