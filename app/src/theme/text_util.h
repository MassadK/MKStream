// Small text helpers with no drawing in them (testable).
#pragma once

#include <cstdint>
#include <string>
#include <string_view>

namespace text {

// Next code point of UTF-8 text at `i` (advances i); bad bytes come back as U+FFFD.
uint32_t next_codepoint(std::string_view s, size_t& i);

// A letter of a script written from right to left (Hebrew, Arabic and its neighbours).
bool is_rtl(uint32_t cp);
// Any such letter in the text: a subtitle with one is laid out from the right, even when it starts with a Latin name.
bool has_rtl(std::string_view s);

// "9:47 PM"
std::string clock_text(int hour24, int minute);
// "1:02:03", "4:05"
std::string position_text(int64_t ms);
// "1h 10min", "10min", "45s"
std::string length_text(int64_t ms);

}  // namespace text
