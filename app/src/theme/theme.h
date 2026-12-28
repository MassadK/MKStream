// Every colour, font and shared size of the app, at the 1920x1080 the TV draws.
// Screens take their look from here, so another theme (a different layout) can bring its own screens and reuse the rest.
#pragma once

#include <cstdint>

namespace theme {

struct Color {
  uint8_t r, g, b, a;
  constexpr bool operator==(const Color&) const = default;
  constexpr Color with_alpha(uint8_t na) const { return {r, g, b, na}; }
};

constexpr Color hex(uint32_t rgb, uint8_t a = 255) {
  return {static_cast<uint8_t>(rgb >> 16), static_cast<uint8_t>(rgb >> 8), static_cast<uint8_t>(rgb), a};
}

constexpr float kScreenW = 1920.f;
constexpr float kScreenH = 1080.f;

constexpr Color kBackground = hex(0x101314);
constexpr Color kPanel = hex(0x25292b);
constexpr Color kButton = hex(0x33383b);
constexpr Color kSheet = hex(0x14181a, 247);       // a dialog over the picture
constexpr Color kOverVideo = hex(0x33383b, 209);   // a button over the picture
constexpr Color kWhite = hex(0xffffff);
constexpr Color kSoft = hex(0xd5d9dc);
constexpr Color kMuted = hex(0xa3a9ad);
constexpr Color kFaint = hex(0x6b7276);            // there when looked for, like the version
constexpr Color kOnWhite = hex(0x4b5256);          // the second line on a selected (white) row
constexpr Color kBlack = hex(0x000000);

// Round and Classic are for subtitles only.
enum class Font : uint8_t { Regular, Medium, SemiBold, Round, Classic, Count };

// Where a screen's content sits.
constexpr float kContentX = 172.f;
constexpr float kContentRight = 1872.f;
constexpr float kContentW = kContentRight - kContentX;
constexpr float kPanelPad = 56.f;  // inside a panel at the right
// The player's time bar.
constexpr float kBarX = 96.f;
constexpr float kBarW = 1728.f;

// The selected look: white, then a gap in the background colour, then a white ring.
constexpr float kFocusGap = 4.f;
constexpr float kFocusRing = 5.f;

}  // namespace theme
