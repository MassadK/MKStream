#include "ui/draw.h"

#include <algorithm>
#include <cmath>
#include <ctime>

#include "gfx/texture.h"
#include "theme/text_util.h"

namespace ui {

using namespace theme;

void focus_ring(Ctx& c, const Rect& r, float radius) {
  const float o = kFocusGap + kFocusRing;
  c.r.ring({r.x - kFocusGap, r.y - kFocusGap, r.w + 2 * kFocusGap, r.h + 2 * kFocusGap}, kBackground, radius + kFocusGap, kFocusGap);
  c.r.ring({r.x - o, r.y - o, r.w + 2 * o, r.h + 2 * o}, kWhite, radius + o, kFocusRing);
}

float app_name(Ctx& c, float x, float y, float h) {
  const float w = app_name_width(h);
  c.icons.draw(c.r, "name", {x, y, w, h}, kWhite);
  return w;
}

Rect button(Ctx& c, float x, float y, std::string_view icon, std::string_view label, bool on) {
  constexpr float kH = 66, kPad = 30, kIcon = 24, kGap = 14;
  const gfx::TextStyle st{on ? Font::SemiBold : Font::Regular, 25, on ? kBackground : kWhite, kH};
  const float lead = icon.empty() ? 0 : label.empty() ? kIcon : kIcon + kGap;
  const Rect r{x, y, label.empty() ? kH : kPad * 2 + lead + c.text.measure(st, label), kH};
  c.r.rect(r, on ? kWhite : kButton, kH / 2);
  if (on) focus_ring(c, r, kH / 2);
  if (!icon.empty()) c.icons.draw(c.r, icon, {label.empty() ? x + (kH - kIcon) / 2 : x + kPad, y + (kH - kIcon) / 2, kIcon, kIcon}, st.color);
  c.text.draw(c.r, st, x + kPad + lead, y, label);
  return r;
}

Rect switch_button(Ctx& c, float x, float y, std::string_view label, bool set, bool on) {
  constexpr float kH = 66, kPad = 30, kGap = 16, kSwitchW = 74, kSwitchH = 42;
  const gfx::TextStyle st{on ? Font::SemiBold : Font::Regular, 25, on ? kBackground : set ? kWhite : kMuted, kH};
  const float w = c.text.measure(st, label);
  const Rect r{x, y, kPad + w + kGap + kSwitchW + (kH - kSwitchH) / 2, kH};
  c.r.rect(r, on ? kWhite : kButton, kH / 2);
  if (on) focus_ring(c, r, kH / 2);
  c.text.draw(c.r, st, x + kPad, y, label);
  toggle(c, x + kPad + w + kGap, y + (kH - kSwitchH) / 2, set, on);
  return r;
}

void round_button(Ctx& c, const Rect& r, std::string_view icon, std::string_view text, bool on) {
  const Color ink = on ? kBackground : kWhite;
  c.r.rect(r, on ? kWhite : kOverVideo, r.w / 2);
  if (on) focus_ring(c, r, r.w / 2);
  if (!text.empty()) {
    c.text.draw_centered(c.r, {Font::SemiBold, 25, ink, r.h}, r.x + r.w / 2, r.y, text);
    return;
  }
  const float s = std::round(r.w * 0.42f);
  c.icons.draw(c.r, icon, {std::round(r.x + (r.w - s) / 2), std::round(r.y + (r.h - s) / 2), s, s}, ink);
}

float side_panel(Ctx& c, float w, std::string_view title) {
  const float x = kScreenW - w;
  c.r.rect({0, 0, kScreenW, kScreenH}, hex(0x080a0b, 115));
  c.r.gradient({x - 80, 0, 80, kScreenH}, Dir::Right, {{0, kBlack.with_alpha(0)}, {1, kBlack.with_alpha(110)}});
  c.r.rect({x, 0, w, kScreenH}, kSheet);
  c.text.draw(c.r, {Font::SemiBold, 38, kWhite, 57}, x + kPanelPad, 70, title, w - 2 * kPanelPad);
  return x + kPanelPad;
}

void panel_row(Ctx& c, const Rect& r, std::string_view name, std::string_view note, bool chosen, bool on) {
  if (on) c.r.rect(r, kWhite, 18);
  const Color ink = on ? kBackground : chosen ? kWhite : kSoft;
  if (chosen) c.icons.draw(c.r, "check", {r.x + 22, r.y + (r.h - 26) / 2, 26, 26}, ink);
  const gfx::TextStyle side{Font::Regular, 22, on ? kOnWhite : kMuted, r.h};
  const float note_w = note.empty() ? 0 : c.text.measure(side, note);
  c.text.draw(c.r, {on || chosen ? Font::SemiBold : Font::Regular, 25, ink, r.h}, r.x + 66, r.y, name, r.w - 66 - 22 - note_w - 16);
  if (!note.empty()) c.text.draw(c.r, side, r.x + r.w - 22 - note_w, r.y, note);
}

void pill(Ctx& c, const Rect& r, std::string_view name, bool chosen, bool on, float size) {
  c.r.rect(r, chosen ? kWhite : on ? kButton : kPanel, r.h / 2);
  if (on) focus_ring(c, r, r.h / 2);
  c.text.draw_centered(c.r, {chosen ? Font::SemiBold : Font::Regular, size, chosen ? kBackground : kSoft, r.h}, r.x + r.w / 2, r.y, name);
}

void toggle(Ctx& c, float x, float y, bool set, bool on_white) {
  c.r.rect({x, y, 74, 42}, set ? (on_white ? kBackground : kWhite) : hex(on_white ? 0xb9bfc2 : 0x4b5256), 21);
  c.r.rect({x + (set ? 37.f : 5.f), y + 5, 32, 32}, set ? (on_white ? kWhite : kBackground) : (on_white ? kWhite : hex(0xc3c8cb)), 16);
}

void heading(Ctx& c, float x, float y, std::string_view title, std::string_view note) {
  const float w = c.text.draw(c.r, {Font::SemiBold, 28, kWhite, 42}, x, y, title);
  c.text.draw(c.r, {Font::Regular, 23, kMuted, 42}, x + w + 16, y + 2, note);
}

bool arrow(platform::Action a, Dir& way) {
  switch (a) {
    case platform::Action::Up: way = Dir::Up; return true;
    case platform::Action::Down: way = Dir::Down; return true;
    case platform::Action::Left: way = Dir::Left; return true;
    case platform::Action::Right: way = Dir::Right; return true;
    default: return false;
  }
}

void clock(Ctx& c, float right, float y, float size) {
  const std::time_t t = std::time(nullptr);
  std::tm lt{};
  localtime_r(&t, &lt);
  const std::string s = text::clock_text(lt.tm_hour, lt.tm_min);
  const gfx::TextStyle st{Font::Medium, size, kWhite};
  c.text.draw(c.r, st, right - c.text.measure(st, s), y, s);
}

void subtitle(Ctx& c, std::string_view text, float bottom) {
  if (text.empty()) return;
  constexpr float kMaxW = 1400;
  const bool rtl = text::has_rtl(text);
  // Arabic letters are smaller for the same size, so they are set larger.
  gfx::TextStyle st{Font::Medium, rtl ? 52.f : 44.f, kWhite, rtl ? 74.f : 58.f, rtl ? gfx::Flow::RightToLeft : gfx::Flow::Auto};
  const auto lines = c.text.wrap(st, kMaxW, text);
  float y = bottom - st.line_height * static_cast<float>(lines.size());
  gfx::TextStyle edge = st;
  for (const auto& line : lines) {
    const float x = std::round((kScreenW - c.text.measure(st, line)) / 2);
    // A soft shadow under a firm outline.
    edge.color = kBlack.with_alpha(40);
    for (int i = 0; i < 12; ++i) {
      const float a = static_cast<float>(i) * 6.2831853f / 12;
      c.text.draw(c.r, edge, x + std::cos(a) * 5, y + 2 + std::sin(a) * 5, line);
    }
    edge.color = kBlack.with_alpha(200);
    for (const auto& [dx, dy] : {std::pair{-2.f, 0.f}, {2.f, 0.f}, {0.f, -2.f}, {0.f, 3.f}, {-2.f, 2.f}, {2.f, 2.f}, {-1.f, -1.f}, {1.f, -1.f}})
      c.text.draw(c.r, edge, x + dx, y + dy, line);
    c.text.draw(c.r, st, x, y, line);
    y += st.line_height;
  }
}

void subtitle_picture(Ctx& c, const gfx::Texture& t, float bottom) {
  // Made for a screen of this size; a larger one is brought back to it.
  const float k = std::min(1.f, 1700.f / static_cast<float>(std::max(1, t.w)));
  const float w = std::round(static_cast<float>(t.w) * k), h = std::round(static_cast<float>(t.h) * k);
  c.r.image({std::round((kScreenW - w) / 2), std::round(bottom - h), w, h}, t, gfx::cover_uv(t.w, t.h, w, h), 0, kWhite);
}

void Toast::draw(Ctx& c) {
  if (text_.empty() || c.now_ms >= until_) return;
  const auto fade = [&](uint8_t a) { return static_cast<uint8_t>(static_cast<float>(a) * std::min(1.f, (until_ - c.now_ms) / 300)); };
  constexpr float kLine = 38, kPadX = 36, kPadY = 20;
  const gfx::TextStyle st{Font::Medium, 25, kWhite.with_alpha(fade(255)), kLine};
  const auto lines = c.text.wrap(st, 1100, text_);
  float w = 0;
  for (const auto& l : lines) w = std::max(w, c.text.measure(st, l));
  const float h = kLine * static_cast<float>(lines.size()) + 2 * kPadY;
  const Rect r{std::round((kScreenW - w) / 2 - kPadX), 60, w + 2 * kPadX, h};
  c.r.rect(r, kSheet.with_alpha(fade(kSheet.a)), 32);
  float y = r.y + kPadY;
  for (const auto& l : lines) {
    c.text.draw_centered(c.r, st, kScreenW / 2, y, l);
    y += kLine;
  }
}

}  // namespace ui
