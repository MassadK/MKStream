// How the owner wants subtitles drawn, kept on the PC. A colour can also be set by its code ("#FFD84A").
#pragma once

#include <optional>
#include <string>
#include <string_view>

#include "theme/theme.h"

namespace data {

enum class SubtitleFont { Clean, Round, Classic };
// The languages looked for on the internet.
enum class SubtitleSearch { Both, Arabic, English };

struct SubtitleLook {
  static constexpr int kLeast = 10, kStep = 5;  // brightness, %

  theme::Color color = theme::kWhite;
  std::optional<theme::Color> own;        // the colour the owner set by its code
  int brightness = 100, hdr_brightness = 60;  // apart: the TV shows the same white much brighter in HDR
  SubtitleFont font = SubtitleFont::Clean;
  SubtitleSearch search = SubtitleSearch::Both;

  int& shown_brightness(bool hdr) { return hdr ? hdr_brightness : brightness; }
  // The colour as it is drawn.
  theme::Color ink(bool hdr) const { return dimmed(color, hdr); }
  // Subtitles that are pictures keep their own colours, only darker.
  theme::Color tint(bool hdr) const { return dimmed(theme::kWhite, hdr); }

 private:
  theme::Color dimmed(theme::Color c, bool hdr) const;
};

SubtitleLook read_subtitle_look(std::string_view json);
std::string to_json(const SubtitleLook& look);

// "#FFD84A"
std::string color_code(theme::Color c);
// From "FFD84A", with or without "#", capitals or not. Nothing when it isn't one.
std::optional<theme::Color> color_of(std::string_view code);

// A colour as its place in the rainbow (0 to 360), how strong it is and how light (0 to 1).
struct Hsv {
  float hue = 0, strength = 0, light = 1;
};
Hsv to_hsv(theme::Color c);
theme::Color to_color(const Hsv& h);

}  // namespace data
