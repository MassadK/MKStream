#include "ui/people.h"

#include <algorithm>

#include "theme/text_util.h"
#include "ui/movies.h"

namespace ui {

using namespace theme;

namespace {
constexpr float kFace = 188;

std::string initials(const std::string& name) {
  std::string out;
  bool start = true;
  for (size_t i = 0; i < name.size();) {
    const size_t at = i;
    const uint32_t cp = text::next_codepoint(name, i);
    if (start && cp != ' ') out += name.substr(at, i - at);
    start = cp == ' ';
  }
  return out.size() > 8 ? out.substr(0, 1) : out;
}
}  // namespace

Strip strip_of(size_t shown, float x, float w, float h, float gap) {
  Strip s;
  s.shown = shown;
  s.x = x;
  s.w = w;
  s.h = h;
  s.gap = gap;
  return s;
}

Strip cast_strip(float x) { return strip_of(7, x, kFace, kFace, (kContentW - 7 * kFace) / 6); }

void cast_row(Ctx& c, const std::vector<data::Person>& cast, const Strip& s, float y, bool focused) {
  heading(c, s.x, y - 62, "Cast and crew", std::to_string(s.count()));
  size_t from = 0, to = 0;
  s.visible(from, to);
  c.r.push_clip({s.x - 32, y - 12, s.right() - s.x + 64, 330});
  for (size_t i = from; i < to; ++i) {
    const Rect r = s.rect(i, y);
    const auto& p = cast[i];
    const bool on = focused && s.focus() == i;
    const std::string pic = data::sized(p.picture, kFace, kFace);
    picture(c, pic, r, kFace / 2, 2);
    if (pic.empty() || c.images.failed(pic)) c.text.draw_centered(c.r, {Font::Medium, 56, kMuted, r.h}, r.x + r.w / 2, r.y, initials(p.name));
    if (on) focus_ring(c, r, kFace / 2);
    const float ty = r.y + r.h + (on ? 18.f : 14.f), room = kFace + s.gap - 12;
    const gfx::TextStyle name{Font::Medium, 25, kWhite, 37}, role{Font::Regular, 23, kMuted, 35};
    const float nw = std::min(room, c.text.measure(name, p.name)), rw = std::min(room, c.text.measure(role, p.role));
    c.text.draw(c.r, name, r.x + (r.w - nw) / 2, ty, p.name, room);
    c.text.draw(c.r, role, r.x + (r.w - rw) / 2, ty + 37, p.role, room);
  }
  c.r.pop_clip();
  strip_arrows(c, s, y);
}

void extras_row(Ctx& c, const std::vector<data::Extra>& extras, const Strip& s, float y, bool focused) {
  heading(c, s.x, y - 62, "Trailers and extras", std::to_string(s.count()));
  size_t from = 0, to = 0;
  s.visible(from, to);
  c.r.push_clip({s.x - 12, y - 12, s.right() - s.x + 24, s.h + 90});
  for (size_t i = from; i < to; ++i) {
    const Rect r = s.rect(i, y);
    const auto& e = extras[i];
    const bool on = focused && s.focus() == i;
    picture(c, data::sized(e.picture, r.w, r.h), r, 20, 2);
    if (on) focus_ring(c, r, 20);
    const float ty = r.y + r.h + (on ? 18.f : 14.f);
    const gfx::TextStyle len{Font::Regular, 22, kMuted, 33};
    const float lw = c.text.measure(len, e.length);
    c.text.draw(c.r, {Font::Medium, 21, kWhite, 33}, r.x + 4, ty, e.title, r.w - 8 - lw - 10);
    c.text.draw(c.r, len, r.x + r.w - 4 - lw, ty, e.length);
  }
  c.r.pop_clip();
  strip_arrows(c, s, y);
}

std::string listed(const std::vector<std::string>& names, size_t most) {
  std::string out;
  for (size_t i = 0; i < names.size() && i < most; ++i) out += (i ? ", " : "") + names[i];
  return out;
}

std::string cast_names(const std::vector<data::Person>& cast, size_t most) {
  std::vector<std::string> names;
  for (const auto& p : cast)
    if (!p.id.starts_with("director")) names.push_back(p.name);
  return listed(names, most);
}

}  // namespace ui
