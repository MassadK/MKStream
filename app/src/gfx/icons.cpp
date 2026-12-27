#include "gfx/icons.h"

#include <fstream>
#include <sstream>

#include "app/log.h"
#include "gfx/texture.h"

namespace gfx {

bool Icons::load(const std::string& assets_dir) {
  atlas_ = load_png(assets_dir + "icons.png");
  std::ifstream index(assets_dir + "icons.txt");
  std::string line;
  while (std::getline(index, line)) {
    std::istringstream s(line);
    std::string name;
    Rect r;
    if (s >> name >> r.x >> r.y >> r.w >> r.h) where_[name] = r;
  }
  return atlas_.id != 0 && !where_.empty();
}

void Icons::draw(Renderer& r, std::string_view name, const Rect& box, Color c) const {
  const auto it = where_.find(std::string(name));
  if (it == where_.end() || !atlas_.id) return;
  const Rect& a = it->second;
  const auto aw = static_cast<float>(atlas_.w), ah = static_cast<float>(atlas_.h);
  r.image(box, atlas_, {a.x / aw, a.y / ah, a.w / aw, a.h / ah}, 0, c);
}

}  // namespace gfx
