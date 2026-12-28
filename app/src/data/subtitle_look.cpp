#include "data/subtitle_look.h"

#include <algorithm>
#include <cmath>
#include <cstdio>

#include "data/json.h"

namespace data {
namespace {

constexpr const char* kFonts[] = {"clean", "round", "classic"};
constexpr const char* kSearches[] = {"both", "arabic", "english"};

uint8_t channel(float v) { return static_cast<uint8_t>(std::lround(std::clamp(v, 0.f, 1.f) * 255)); }

}  // namespace

theme::Color SubtitleLook::dimmed(theme::Color c, bool hdr) const {
  const float k = static_cast<float>(std::clamp(hdr ? hdr_brightness : brightness, kLeast, 100)) / 100;
  const auto one = [k](uint8_t v) { return static_cast<uint8_t>(std::lround(static_cast<float>(v) * k)); };
  return {one(c.r), one(c.g), one(c.b), c.a};
}

SubtitleLook read_subtitle_look(std::string_view text) {
  const auto doc = json::Doc::parse(text);
  const auto r = doc.root();
  SubtitleLook look;
  look.color = color_of(r["color"].str()).value_or(look.color);
  look.own = color_of(r["own"].str());
  const auto share = [&](const char* key, int usual) { return std::clamp(static_cast<int>(r[key].integer(usual)), SubtitleLook::kLeast, 100); };
  look.brightness = share("brightness", look.brightness);
  look.hdr_brightness = share("hdrBrightness", look.hdr_brightness);
  const std::string font = r["font"].str();
  for (int i = 0; i < 3; ++i)
    if (font == kFonts[i]) look.font = static_cast<SubtitleFont>(i);
  const std::string search = r["search"].str();
  for (int i = 0; i < 3; ++i)
    if (search == kSearches[i]) look.search = static_cast<SubtitleSearch>(i);
  return look;
}

std::string to_json(const SubtitleLook& look) {
  const auto code = [](theme::Color c) {
    std::string s = color_code(c);
    for (char& x : s) x = x >= 'A' && x <= 'F' ? static_cast<char>(x - 'A' + 'a') : x;
    return json::quote(s);
  };
  std::string out = "{\"color\":" + code(look.color);
  if (look.own) out += ",\"own\":" + code(*look.own);
  return out + ",\"brightness\":" + std::to_string(look.brightness) + ",\"hdrBrightness\":" + std::to_string(look.hdr_brightness) + ",\"font\":\"" + kFonts[static_cast<int>(look.font)] + "\",\"search\":\"" + kSearches[static_cast<int>(look.search)] + "\"}";
}

std::string color_code(theme::Color c) {
  char b[8];
  std::snprintf(b, sizeof b, "#%02X%02X%02X", c.r, c.g, c.b);
  return b;
}

std::optional<theme::Color> color_of(std::string_view code) {
  if (code.starts_with('#')) code.remove_prefix(1);
  if (code.size() != 6) return std::nullopt;
  uint32_t rgb = 0;
  for (const char ch : code) {
    const int v = ch >= '0' && ch <= '9' ? ch - '0' : ch >= 'a' && ch <= 'f' ? ch - 'a' + 10 : ch >= 'A' && ch <= 'F' ? ch - 'A' + 10 : -1;
    if (v < 0) return std::nullopt;
    rgb = rgb << 4 | static_cast<uint32_t>(v);
  }
  return theme::hex(rgb);
}

Hsv to_hsv(theme::Color c) {
  const float r = static_cast<float>(c.r) / 255, g = static_cast<float>(c.g) / 255, b = static_cast<float>(c.b) / 255;
  const float most = std::max({r, g, b}), range = most - std::min({r, g, b});
  Hsv h{0, most > 0 ? range / most : 0, most};
  if (range <= 0) return h;
  const float sixth = most == r ? (g - b) / range : most == g ? (b - r) / range + 2 : (r - g) / range + 4;
  h.hue = sixth < 0 ? sixth * 60 + 360 : sixth * 60;
  return h;
}

theme::Color to_color(const Hsv& h) {
  const auto one = [&](float n) {
    const float k = std::fmod(n + h.hue / 60, 6.f);
    return channel(h.light * (1 - h.strength * std::clamp(std::min(k, 4 - k), 0.f, 1.f)));
  };
  return {one(5), one(3), one(1), 255};
}

}  // namespace data
