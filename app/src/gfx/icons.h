// Line icons drawn ahead of time into assets/icons.png (tools/make_icons.py).
#pragma once

#include <string>
#include <string_view>
#include <unordered_map>

#include "gfx/renderer.h"

namespace gfx {

class Icons {
 public:
  bool load(const std::string& assets_dir);
  // An icon filling `box`, tinted (icons are white shapes).
  void draw(Renderer& r, std::string_view name, const Rect& box, Color c) const;

 private:
  Texture atlas_;
  std::unordered_map<std::string, Rect> where_;  // px in the atlas
};

}  // namespace gfx
