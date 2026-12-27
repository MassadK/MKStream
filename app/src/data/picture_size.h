// Keeping pictures the size they were asked for. The PC sends pictures at the exact size asked (pic?w=&h=), but
// when Plex can't resize one it may come whole (a 4K poster is 33 MB once decoded): the TV ran out of memory
// that way. So a picture is decoded smaller (JPEG's own 1/2, 1/4, 1/8) and then shrunk to at most twice the size
// asked, never kept huge.
#pragma once

#include <cstdint>
#include <string_view>
#include <vector>

namespace data {

// The w= and h= of a picture address (0 when missing).
void asked_size(std::string_view path, int& w, int& h);

// The biggest shrink (num/denom from `factors`) that still leaves the picture at least the size asked.
struct Scale {
  int num = 1, denom = 1;
};
Scale pick_scale(int w, int h, int want_w, int want_h, const std::vector<Scale>& factors);

// Shrinks RGB pixels by a whole factor (averaging blocks) until neither side is over twice the size asked, and
// no side is over max_side. Returns false when nothing needed doing.
// channels: 3 (RGB) or 4 (RGBA, a see-through PNG).
bool shrink_rgb(std::vector<uint8_t>& rgb, int& w, int& h, int want_w, int want_h, int max_side = 2048, int channels = 3);

}  // namespace data
