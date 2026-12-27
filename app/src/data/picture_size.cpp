#include "data/picture_size.h"

#include <algorithm>
#include <cstdlib>
#include <string>

namespace data {

void asked_size(std::string_view path, int& w, int& h) {
  w = h = 0;
  const auto value = [&](std::string_view key) {
    for (size_t at = path.find(key); at != std::string_view::npos; at = path.find(key, at + 1)) {
      if (at == 0 || (path[at - 1] != '&' && path[at - 1] != '?')) continue;
      return std::atoi(std::string(path.substr(at + key.size(), 8)).c_str());
    }
    return 0;
  };
  w = value("w=");
  h = value("h=");
}

Scale pick_scale(int w, int h, int want_w, int want_h, const std::vector<Scale>& factors) {
  Scale best;
  if (want_w <= 0 || want_h <= 0) return best;
  long best_area = static_cast<long>(w) * h;
  for (const auto& f : factors) {
    if (f.num <= 0 || f.denom <= 0 || f.num >= f.denom) continue;
    const int sw = (w * f.num + f.denom - 1) / f.denom, sh = (h * f.num + f.denom - 1) / f.denom;
    if (sw < want_w || sh < want_h) continue;
    const long area = static_cast<long>(sw) * sh;
    if (area < best_area) {
      best_area = area;
      best = f;
    }
  }
  return best;
}

bool shrink_rgb(std::vector<uint8_t>& rgb, int& w, int& h, int want_w, int want_h, int max_side, int channels) {
  const auto ch = static_cast<size_t>(channels);
  int k = 1;
  const auto too_big = [&](int kk) {
    const int sw = w / kk, sh = h / kk;
    if (sw > max_side || sh > max_side) return true;
    return want_w > 0 && want_h > 0 && sw > 2 * want_w && sh > 2 * want_h;
  };
  while (too_big(k) && w / (k + 1) >= 1 && h / (k + 1) >= 1) ++k;
  if (k == 1) return false;
  const int nw = w / k, nh = h / k;
  std::vector<uint8_t> out(static_cast<size_t>(nw) * static_cast<size_t>(nh) * ch);
  const int n = k * k;
  for (int y = 0; y < nh; ++y)
    for (int x = 0; x < nw; ++x)
      for (size_t c = 0; c < ch; ++c) {
        int sum = 0;
        for (int dy = 0; dy < k; ++dy) {
          const uint8_t* row = &rgb[(static_cast<size_t>(y * k + dy) * static_cast<size_t>(w) + static_cast<size_t>(x * k)) * ch + c];
          for (size_t dx = 0; dx < static_cast<size_t>(k); ++dx) sum += row[dx * ch];
        }
        out[(static_cast<size_t>(y) * static_cast<size_t>(nw) + static_cast<size_t>(x)) * ch + c] = static_cast<uint8_t>(sum / n);
      }
  rgb.swap(out);
  w = nw;
  h = nh;
  return true;
}

}  // namespace data
