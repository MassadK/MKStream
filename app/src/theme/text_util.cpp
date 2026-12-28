#include "theme/text_util.h"

#include <algorithm>
#include <cstdio>

namespace text {

uint32_t next_codepoint(std::string_view s, size_t& i) {
  constexpr uint32_t kBad = 0xFFFD;
  const auto byte = [&](size_t at) { return static_cast<uint8_t>(s[at]); };
  const uint8_t b = byte(i++);
  if (b < 0x80) return b;
  const int more = b >= 0xF0 && b < 0xF5 ? 3 : b >= 0xE0 && b < 0xF0 ? 2 : b >= 0xC2 && b < 0xE0 ? 1 : 0;
  if (more == 0) return kBad;
  uint32_t cp = b & (0x3Fu >> more);
  for (int k = 0; k < more; ++k) {
    if (i >= s.size() || (byte(i) & 0xC0) != 0x80) return kBad;
    cp = (cp << 6) | (byte(i++) & 0x3Fu);
  }
  if ((more == 2 && cp < 0x800) || (more == 3 && (cp < 0x10000 || cp > 0x10FFFF)) || (cp >= 0xD800 && cp < 0xE000)) return kBad;
  return cp;
}

bool is_rtl(uint32_t cp) {
  if (cp >= 0x0660 && cp <= 0x0669) return false;  // Arabic digits run left to right
  return (cp >= 0x0590 && cp <= 0x08FF) || (cp >= 0xFB1D && cp <= 0xFDFF) || (cp >= 0xFE70 && cp <= 0xFEFC);
}

bool has_rtl(std::string_view s) {
  for (size_t i = 0; i < s.size();)
    if (is_rtl(next_codepoint(s, i))) return true;
  return false;
}

std::string clock_text(int hour24, int minute) {
  char b[16];
  std::snprintf(b, sizeof b, "%d:%02d %s", hour24 % 12 ? hour24 % 12 : 12, minute, hour24 < 12 ? "AM" : "PM");
  return b;
}

std::string position_text(int64_t ms) {
  const int64_t s = std::max<int64_t>(0, ms) / 1000;
  char b[32];
  if (s >= 3600) std::snprintf(b, sizeof b, "%d:%02d:%02d", static_cast<int>(s / 3600), static_cast<int>(s / 60 % 60), static_cast<int>(s % 60));
  else std::snprintf(b, sizeof b, "%d:%02d", static_cast<int>(s / 60), static_cast<int>(s % 60));
  return b;
}

std::string length_text(int64_t ms) {
  const int64_t s = std::max<int64_t>(0, ms) / 1000;
  if (s < 60) return std::to_string(s) + "s";
  const int64_t min = (s + 30) / 60;
  if (min < 60) return std::to_string(min) + "min";
  return std::to_string(min / 60) + "h" + (min % 60 ? " " + std::to_string(min % 60) + "min" : "");
}

}  // namespace text
