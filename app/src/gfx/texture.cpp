#include "gfx/texture.h"

#include "app/log.h"
#include "stb_image.h"

namespace gfx {

Texture load_png(const std::string& path) {
  int w = 0, h = 0, n = 0;
  stbi_uc* px = stbi_load(path.c_str(), &w, &h, &n, 4);
  if (!px) {
    logx::error("picture missing: " + path);
    return {};
  }
  Texture t = make_texture(px, w, h, 4);
  stbi_image_free(px);
  return t;
}

Rect cover_uv(int w, int h, float box_w, float box_h, float align_x) {
  if (w <= 0 || h <= 0 || box_w <= 0 || box_h <= 0) return {0, 0, 1, 1};
  const float pic = static_cast<float>(w) / static_cast<float>(h);
  const float box = box_w / box_h;
  if (pic > box) {
    const float uw = box / pic;
    return {(1 - uw) * align_x, 0, uw, 1};
  }
  const float vh = pic / box;
  return {0, (1 - vh) / 2, 1, vh};
}

}  // namespace gfx
