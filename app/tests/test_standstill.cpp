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
  CHECK_EQ(s.at_ms(), static_cast<int64_t>(519'000));
  // After a move it is counted anew.
  s.stirred(33'000);
  CHECK_EQ(s.lasts(34'000), static_cast<uint64_t>(1000));
}
