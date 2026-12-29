#include "check.h"
#include "data/standstill.h"

TEST("a picture that stands still while it should play is noticed") {
  data::Standstill s;
  CHECK_EQ(s.lasts(50'000), static_cast<uint64_t>(0));
  s.stirred(1000);
  s.begins(0, 1000);  // still loading
  CHECK_EQ(s.lasts(50'000), static_cast<uint64_t>(0));
  // It plays: what is held begins later and later.
  for (int i = 0; i < 20; ++i) s.begins(500 + i, 2000 + static_cast<uint64_t>(i) * 1000);
  CHECK(s.lasts(21'400) < 1000);
  // Frozen: the same beginning again and again, then no word at all.
  s.begins(519, 25'000);
  CHECK_EQ(s.lasts(32'000), static_cast<uint64_t>(11'000));
  // After a move it is counted anew.
  s.stirred(33'000);
  CHECK_EQ(s.lasts(34'000), static_cast<uint64_t>(1000));
}

TEST("a picture with nothing ahead of it while the time goes on is noticed too") {
  data::Standstill s;
  for (int i = 0; i < 10; ++i) {
    const uint64_t now = 1000 + static_cast<uint64_t>(i) * 1000;
    s.begins(100 + i, now);
    s.ahead(i < 3 ? 5 : 0, now);
  }
  CHECK_EQ(s.lasts(10'500), static_cast<uint64_t>(6500));
  s.ahead(2, 11'000);
  CHECK(s.lasts(11'000) < 2000);
}
