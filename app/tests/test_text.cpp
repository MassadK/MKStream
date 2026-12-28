#include "check.h"
#include "theme/text_util.h"

TEST("letters are read from UTF-8, bad bytes don't stop it") {
  size_t i = 0;
  const std::string_view s = "a\xD9\x85\xFFz";
  CHECK_EQ(text::next_codepoint(s, i), uint32_t{'a'});
  CHECK_EQ(text::next_codepoint(s, i), uint32_t{0x0645});
  CHECK_EQ(text::next_codepoint(s, i), uint32_t{0xFFFD});
  CHECK_EQ(text::next_codepoint(s, i), uint32_t{'z'});
  CHECK_EQ(i, s.size());
}

TEST("a line with any Arabic runs from the right, digits alone don't") {
  CHECK(text::has_rtl("Netflix هو"));
  CHECK(!text::has_rtl("hello 123"));
  CHECK(!text::has_rtl("٣"));
}

TEST("times are written as on the player") {
  CHECK_EQ(text::position_text(2892'000), std::string("48:12"));
  CHECK_EQ(text::position_text(3723'000), std::string("1:02:03"));
  CHECK_EQ(text::length_text(70 * 60'000), std::string("1h 10min"));
  CHECK_EQ(text::length_text(120 * 60'000), std::string("2h"));
  CHECK_EQ(text::length_text(45'000), std::string("45s"));
  CHECK_EQ(text::clock_text(7, 5), std::string("7:05 AM"));
  CHECK_EQ(text::clock_text(0, 0), std::string("12:00 AM"));
  CHECK_EQ(text::clock_text(12, 30), std::string("12:30 PM"));
  CHECK_EQ(text::clock_text(21, 47), std::string("9:47 PM"));
}
