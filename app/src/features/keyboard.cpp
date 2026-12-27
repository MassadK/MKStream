#include "features/keyboard.h"

#include <cmath>

#include "ui/nearest.h"

namespace features {

using namespace theme;
using platform::Action;

namespace {
constexpr std::string_view kLetters = "1234567890qwertyuiopasdfghjkl'zxcvbnm-.&";
constexpr const char* kActions[] = {"Space", "Delete", "Clear", "Search"};
enum Act : size_t { kSpace, kDelete, kClear, kSearch, kActionCount };
constexpr size_t kLongest = 80;
constexpr float kKey = 84, kGap = 12, kGridW = 10 * kKey + 9 * kGap;
constexpr ui::Rect kBox{(kScreenW - kGridW) / 2 - 60, 180, kGridW + 120, 740};
constexpr ui::Rect kField{kBox.x + 60, kBox.y + 104, kGridW, 78};

// Takes the last letter off, whole (UTF-8).
void drop_last(std::string& s) {
  while (!s.empty() && (static_cast<unsigned char>(s.back()) & 0xC0) == 0x80) s.pop_back();
  if (!s.empty()) s.pop_back();
}
}  // namespace

Keyboard::Keyboard(std::string title, std::string text, std::function<void(const std::string&)> done) : title_(std::move(title)), text_(std::move(text)), done_(std::move(done)) {
  const float top = kField.y + kField.h + 34;
  for (size_t i = 0; i < kLetters.size(); ++i)
    keys_.push_back({kField.x + static_cast<float>(i % 10) * (kKey + kGap), top + static_cast<float>(i / 10) * (kKey + kGap), kKey, kKey});
  constexpr float kWide = (kGridW - 3 * kGap) / 4;
  for (size_t i = 0; i < kActionCount; ++i) keys_.push_back({kField.x + static_cast<float>(i) * (kWide + kGap), top + 4 * (kKey + kGap) + 8, kWide, 72});
}

void Keyboard::draw(ui::Ctx& c) {
  c.r.rect({0, 0, kScreenW, kScreenH}, hex(0x060809, 170));
  c.r.rect(kBox, kSheet, 40);
  c.text.draw_centered(c.r, {Font::SemiBold, 32, kWhite, 48}, kScreenW / 2, kBox.y + 34, title_);
  c.r.rect(kField, kPanel, 20);
  // A long name shows its end.
  const gfx::TextStyle st{Font::Medium, 30, kWhite, kField.h};
  const float w = c.text.measure(st, text_), room = kField.w - 60;
  const float x = kField.x + 28 - std::max(0.f, w - room);
  c.r.push_clip({kField.x + 24, kField.y, kField.w - 48, kField.h});
  c.text.draw(c.r, st, x, kField.y, text_);
  if (std::fmod(c.now_ms, 1060.f) < 530) c.r.rect({x + w + 3, kField.y + 20, 3, kField.h - 40}, kWhite);
  c.r.pop_clip();
  for (size_t i = 0; i < keys_.size(); ++i) {
    const bool on = i == focus_, letter = i < kLetters.size();
    const ui::Rect& r = keys_[i];
    c.r.rect(r, on ? kWhite : letter ? kPanel : kButton, 18);
    const std::string name = letter ? std::string(1, kLetters[i]) : kActions[i - kLetters.size()];
    c.text.draw_centered(c.r, {on ? Font::SemiBold : Font::Medium, letter ? 31.f : 25.f, on ? kBackground : kWhite, r.h}, r.x + r.w / 2, r.y, name);
  }
}

app::Outcome Keyboard::press() {
  app::Outcome out;
  if (focus_ < kLetters.size()) {
    if (text_.size() < kLongest) text_ += kLetters[focus_];
    return out;
  }
  switch (focus_ - kLetters.size()) {
    case kSpace:
      if (!text_.empty() && text_.size() < kLongest) text_ += ' ';
      break;
    case kDelete: drop_last(text_); break;
    case kClear: text_.clear(); break;
    default:
      done_(text_);
      out.close = true;
  }
  return out;
}

app::Outcome Keyboard::input(ui::Ctx&, const platform::Input& in) {
  app::Outcome out;
  if (in.pointer_moved || in.pointer_click) {
    const size_t i = ui::under(keys_, in.px, in.py);
    if (i == keys_.size()) return out;
    focus_ = i;
    return in.pointer_click ? press() : std::move(out);
  }
  ui::Dir way{};
  if (ui::arrow(in.action, way)) focus_ = ui::nearest(keys_, focus_, way);
  if (in.action == Action::Back) out.close = true;
  // Held down, Delete goes on deleting; letters come one at a time.
  if (in.action == Action::Ok && (!in.repeat || focus_ == kLetters.size() + kDelete)) return press();
  return out;
}

}  // namespace features
