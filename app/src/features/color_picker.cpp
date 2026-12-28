#include "features/color_picker.h"

#include <algorithm>
#include <cmath>
#include <utility>

#include "ui/nearest.h"

namespace features {

using namespace theme;
using platform::Action;

namespace {
constexpr std::string_view kDigits = "0123456789ABCDEF";
constexpr size_t kHue = 0, kStrength = 1, kKeys = 2, kDelete = kKeys + kDigits.size(), kDone = kDelete + 1, kSpots = kDone + 1, kCodeLength = 6;
constexpr float kFieldY = 146, kFieldH = 84, kBarsY = 258, kBarBox = 94, kKeysY = 470, kKeyH = 74, kGap = 12;
constexpr float kHueStep = 6, kStrengthStep = 0.05f;
constexpr float kOut = 22;  // a selected bar's box is wider than the bar
}  // namespace

ColorPicker::ColorPicker(float width, Color color, std::function<void(Color)> changed) : width_(width), changed_(std::move(changed)), mix_(data::to_hsv(color)), code_(data::color_code(color).substr(1)) {
  const float x = kScreenW - width_ + kPanelPad, w = width_ - 2 * kPanelPad;
  for (int i = 0; i < 2; ++i) spots_.push_back({x - kOut, kBarsY + static_cast<float>(i) * (kBarBox + 6), w + 2 * kOut, kBarBox});
  const float key = (w - 3 * kGap) / 4;
  for (size_t i = 0; i < kDigits.size(); ++i) spots_.push_back({x + static_cast<float>(i % 4) * (key + kGap), kKeysY + static_cast<float>(i / 4) * (kKeyH + kGap), key, kKeyH});
  const float y = kKeysY + 4 * (kKeyH + kGap) + 10, half = (w - kGap) / 2;
  spots_.push_back({x, y, half, kKeyH});
  spots_.push_back({x + half + kGap, y, half, kKeyH});
}

void ColorPicker::set(Color c) {
  // White and black have no place in the rainbow: the bar stays where it was.
  const float hue = mix_.hue;
  mix_ = data::to_hsv(c);
  if (mix_.strength <= 0) mix_.hue = hue;
  changed_(c);
}

void ColorPicker::type(char digit) {
  if (fresh_ || code_.size() >= kCodeLength) code_.clear();
  fresh_ = false;
  code_ += digit;
  if (const auto c = data::color_of(code_)) set(*c);
}

void ColorPicker::mixed() {
  // From black nothing would be seen.
  if (mix_.light <= 0) mix_.light = 1;
  const Color c = data::to_color(mix_);
  code_ = data::color_code(c).substr(1);
  fresh_ = true;
  changed_(c);
}

void ColorPicker::slide(int way) {
  const auto by = static_cast<float>(way);
  if (focus_ == kHue) {
    mix_.hue = std::clamp(mix_.hue + by * kHueStep, 0.f, 360.f);
    // A pale colour would hardly change.
    if (mix_.strength < 0.2f) mix_.strength = 0.6f;
  } else {
    mix_.strength = std::clamp(mix_.strength + by * kStrengthStep, 0.f, 1.f);
  }
  mixed();
}

void ColorPicker::slide_to(float share) {
  share = std::clamp(share, 0.f, 1.f);
  if (focus_ == kHue) {
    mix_.hue = share * 360;
    if (mix_.strength < 0.2f) mix_.strength = 0.6f;
  } else {
    mix_.strength = share;
  }
  mixed();
}

void ColorPicker::draw_bar(ui::Ctx& c, size_t which, const char* name, float share) const {
  const ui::Rect& box = spots_[which];
  const bool on = focus_ == which;
  if (on) c.r.rect(box, kWhite, 20);
  const ui::Rect bar{box.x + kOut, box.y + 52, box.w - 2 * kOut, 22};
  c.text.draw(c.r, {on ? Font::SemiBold : Font::Regular, 23, on ? kBackground : kMuted, 32}, bar.x, box.y + 10, name);
  const auto pure = [&](float hue, float strength) { return data::to_color({hue, strength, 1}); };
  if (which == kHue) c.r.gradient(bar, ui::Dir::Right, {{0, pure(0, 1)}, {1 / 6.f, pure(60, 1)}, {2 / 6.f, pure(120, 1)}, {3 / 6.f, pure(180, 1)}, {4 / 6.f, pure(240, 1)}, {5 / 6.f, pure(300, 1)}, {1, pure(360, 1)}});
  else c.r.gradient(bar, ui::Dir::Right, {{0, kWhite}, {1, pure(mix_.hue, 1)}});
  constexpr float knob = 38;
  const ui::Rect k{bar.x + bar.w * share - knob / 2, bar.y + bar.h / 2 - knob / 2, knob, knob};
  c.r.rect({k.x - 4, k.y - 4, knob + 8, knob + 8}, kBackground, knob / 2 + 4);
  c.r.rect(k, kWhite, knob / 2);
  c.r.rect({k.x + 6, k.y + 6, knob - 12, knob - 12}, which == kHue ? pure(mix_.hue, 1) : pure(mix_.hue, mix_.strength), knob / 2 - 6);
}

void ColorPicker::draw(ui::Ctx& c) {
  const float x = ui::side_panel(c, width_, "Your own color", false), w = width_ - 2 * kPanelPad;
  c.r.rect({x, kFieldY, w, kFieldH}, kPanel, 20);
  c.r.rect({x + 16, kFieldY + 14, 56, 56}, data::to_color(mix_), 28);
  c.r.ring({x + 16, kFieldY + 14, 56, 56}, kFaint, 28, 2);
  // What is still to come of the code, as dashes.
  const gfx::TextStyle st{Font::SemiBold, 34, kWhite, kFieldH}, rest{Font::SemiBold, 34, kFaint, kFieldH};
  const float at = x + 94 + c.text.draw(c.r, st, x + 94, kFieldY, "#" + code_);
  if (code_.size() < kCodeLength) c.text.draw(c.r, rest, at + 4, kFieldY, std::string(kCodeLength - code_.size(), '-'));
  draw_bar(c, kHue, "Color", mix_.hue / 360);
  draw_bar(c, kStrength, "Strength", mix_.strength);
  for (size_t i = kKeys; i < kSpots; ++i) {
    const ui::Rect& r = spots_[i];
    const bool on = i == focus_, digit = i < kDelete;
    c.r.rect(r, on ? kWhite : digit ? kPanel : kButton, 18);
    c.text.draw_centered(c.r, {on ? Font::SemiBold : Font::Medium, digit ? 29.f : 25.f, on ? kBackground : kWhite, r.h}, r.x + r.w / 2, r.y, digit ? std::string(1, kDigits[i - kKeys]) : i == kDelete ? "Delete" : "Done");
  }
}

app::Outcome ColorPicker::press() {
  app::Outcome out;
  if (focus_ >= kKeys && focus_ < kDelete) type(kDigits[focus_ - kKeys]);
  if (focus_ == kDelete && !code_.empty()) {
    code_.pop_back();
    fresh_ = false;
  }
  if (focus_ == kDone) {
    changed_(data::to_color(mix_));
    out.close = true;
  }
  return out;
}

app::Outcome ColorPicker::input(ui::Ctx&, const platform::Input& in) {
  app::Outcome out;
  if (in.pointer_moved || in.pointer_click) {
    const size_t i = ui::under(spots_, in.px, in.py);
    if (i < kSpots) focus_ = i;
    if (!in.pointer_click) return out;
    if (i == kSpots) out.close = in.px < kScreenW - width_;
    else if (i < kKeys) slide_to((in.px - spots_[i].x - kOut) / (spots_[i].w - 2 * kOut));
    else return press();
    return out;
  }
  ui::Dir way{};
  if (ui::arrow(in.action, way)) {
    if (focus_ < kKeys && (way == ui::Dir::Left || way == ui::Dir::Right)) slide(way == ui::Dir::Right ? 1 : -1);
    else focus_ = ui::nearest(spots_, focus_, way);
  }
  if (in.action == Action::Back) out.close = true;
  // Held down, Delete goes on deleting.
  if (in.action == Action::Ok && (!in.repeat || focus_ == kDelete)) return press();
  return out;
}

}  // namespace features
