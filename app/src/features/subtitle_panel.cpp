#include "features/subtitle_panel.h"

#include <algorithm>
#include <cmath>
#include <utility>

#include "features/color_picker.h"
#include "features/language_panel.h"

namespace features {

using namespace theme;
using platform::Action;

namespace {
constexpr float kX = kScreenW - SubtitlePanel::kW + kPanelPad, kInner = SubtitlePanel::kW - 2 * kPanelPad;
// A row or a box that can be selected is a little wider than what stands above it.
constexpr float kOut = 22;
constexpr ui::Rect kSource{kX, 138, kInner, 92};
constexpr float kListTop = 244, kStep = 56, kRowH = 54;
constexpr size_t kInView = 5;
constexpr float kListBottom = kListTop + kStep * static_cast<float>(kInView);
// With a language to choose, the row for it takes the place of one of the list's.
constexpr ui::Rect kLanguage{kX - kOut, 132, kInner + 2 * kOut, kRowH};
constexpr float kColorsY = 546, kDot = 48;
constexpr ui::Rect kBrightness{kX - kOut, 676, kInner + 2 * kOut, 134};
constexpr ui::Rect kTrack{kX + 40, kBrightness.y + 66, kInner - 80, 10};
constexpr float kFontsY = 826;
constexpr float kNoteY = 976;

struct Named {
  const char* name;
  Color color;
};
constexpr Named kColors[] = {{"White", kWhite}, {"Cream", hex(0xffe9c2)}, {"Yellow", hex(0xffd84a)}, {"Green", hex(0x9be8a0)}, {"Blue", hex(0x9fd0ff)}};
constexpr size_t kOwn = std::size(kColors), kSwatches = kOwn + 1;
constexpr const char* kFonts[] = {"Clean", "Round", "Classic"};
constexpr const char* kSearches[] = {"Arabic, English", "Arabic", "English"};
// Where the languages to search for stand, at the right of the search.
constexpr float kSearchW = 226;

struct SourceWords {
  const char *icon, *brief, *full;
};
constexpr SourceWords words(data::SubtitleSource s) {
  switch (s) {
    case data::SubtitleSource::Video: return {"video", "In the video", "Inside the video"};
    case data::SubtitleSource::Internet: return {"internet", "Internet", "From the internet"};
    case data::SubtitleSource::File: break;
  }
  return {"file", "Separate file", "Separate file in the folder"};
}

ui::Rect swatch(size_t i) {
  constexpr float w = kInner / static_cast<float>(kSwatches);
  return {kX + w * static_cast<float>(i) + (w - kDot) / 2, kColorsY + 38, kDot, kDot};
}
// With its name under it, for the pointer.
ui::Rect swatch_area(size_t i) {
  const ui::Rect d = swatch(i);
  return {d.x - 14, d.y - 8, d.w + 28, d.h + 42};
}
ui::Rect font_box(size_t i) {
  constexpr float gap = 12, w = (kInner - 2 * gap) / 3;
  return {kX + static_cast<float>(i) * (w + gap), kFontsY + 38, w, 92};
}
void part_name(ui::Ctx& c, float y, std::string_view name) { c.text.draw(c.r, {Font::Regular, 23, kMuted, 32}, kX, y, name); }
// Ink that can be read on it.
Color ink_on(Color c) { return c.r * 3 + c.g * 6 + c.b > 1100 ? kBackground : kWhite; }
}  // namespace

SubtitlePanel::SubtitlePanel(Subject subject) : subject_(std::move(subject)) {
  color_ = color_shown();
  font_ = static_cast<size_t>(subject_.look.font);
  row_ = row_shown();
  seen_ = subject_.online.state;
  if (!rows()) part_ = Part::Colors;
  keep_in_view();
  scroll_.jump(scroll_.target());
}

size_t SubtitlePanel::rows() const {
  const size_t own = subject_.tracks().size();
  return (subject_.can_search() ? 1 : 0) + (own ? own + 1 : 0) + subject_.online.list.size();
}

SubtitlePanel::Row SubtitlePanel::row_at(size_t i) const {
  if (subject_.can_search() && i-- == 0) return {Row::Search};
  const size_t own = subject_.tracks().size();
  if (i < own) return {Row::Track, i};
  if (own && i == own) return {Row::Off};
  return {Row::Find, i - (own ? own + 1 : 0)};
}

size_t SubtitlePanel::row_shown() const {
  const size_t own = subject_.tracks().size(), first = subject_.can_search() ? 1 : 0;
  if (!own) return 0;
  const int chosen = subject_.chosen();
  return first + (chosen >= 0 ? static_cast<size_t>(chosen) : own);
}

float SubtitlePanel::list_top() const { return has_language() ? kListTop + kStep : kListTop; }

ui::Rect SubtitlePanel::row(size_t i) const { return {kX - kOut, list_top() + static_cast<float>(i) * kStep - scroll_.value(), kInner + 2 * kOut, kRowH}; }

size_t SubtitlePanel::color_shown() const {
  for (size_t i = 0; i < kOwn; ++i)
    if (kColors[i].color == subject_.look.color) return i;
  return kOwn;
}

void SubtitlePanel::keep_in_view() {
  const float shown = kListBottom - list_top(), y = static_cast<float>(row_) * kStep;
  scroll_.set_limits(0, std::max(0.f, static_cast<float>(rows()) * kStep - shown));
  if (y < scroll_.target()) scroll_.to(y);
  if (y + kStep > scroll_.target() + shown) scroll_.to(y + kStep - shown);
}

void SubtitlePanel::follow_online() {
  const auto& online = subject_.online;
  // By itself when the video has nothing in the owner's languages: also for the next episode.
  if (online.state == Online::State::Not && subject_.can_search() && std::ranges::none_of(subject_.tracks(), &data::SubtitleTrack::preferred)) subject_.search();
  const bool getting = online.getting >= 0;
  if (part_ == Part::List) {
    if (seen_ == Online::State::Searching && online.state == Online::State::Done && !online.list.empty() && row_at(row_).kind == Row::Search) {
      row_ = first_find();
      keep_in_view();
    }
    if (was_getting_ && !getting && online.note.empty()) {
      row_ = row_shown();
      keep_in_view();
    }
  }
  seen_ = online.state;
  was_getting_ = getting;
}

void SubtitlePanel::update(ui::Ctx& c) {
  // The next episode may have begun, with fewer of them.
  if (row_ >= std::max<size_t>(1, rows())) {
    row_ = rows() ? rows() - 1 : 0;
    keep_in_view();
  }
  if (!rows() && part_ == Part::List) part_ = Part::Colors;
  if (!has_language() && part_ == Part::Language) part_ = first_part();
  if (rows()) follow_online();
  if (const float shown = kListBottom - list_top(); shown != shown_) shown_ = shown, keep_in_view();
  scroll_.update(c.dt_ms, 55);
}

void SubtitlePanel::draw(ui::Ctx& c) {
  if (picking_) return;
  ui::side_panel(c, kW, "Subtitles", false);
  draw_language(c);
  draw_source(c);
  draw_list(c);
  c.r.rect({kX, kColorsY - 12, kInner, 1}, kButton);
  draw_colors(c);
  draw_brightness(c);
  draw_fonts(c);
  draw_note(c);
}

void SubtitlePanel::draw_note(ui::Ctx& c) const {
  const auto& online = subject_.online;
  const int chosen = subject_.chosen();
  std::string said;
  if (part_ == Part::List && row_ < rows())
    if (const Row r = row_at(row_); r.kind == Row::Find && !online.list[r.index].release.empty()) {
      const auto& f = online.list[r.index];
      said = (f.site.empty() ? "Made for: " : "From " + f.site + ", made for: ") + f.release;
      if (f.sure) said += ". The star means it fits this very file.";
    }
  if (said.empty() && chosen >= 0 && subject_.tracks()[static_cast<size_t>(chosen)].picture) said = "These subtitles are pictures from a disc: only their brightness can be changed.";
  if (!online.note.empty()) {
    // What went wrong stands out.
    const gfx::TextStyle loud{Font::Medium, 24, kBackground, 32};
    auto lines = c.text.wrap(loud, kInner, online.note);
    if (lines.size() > 3) lines.resize(3);
    const float h = static_cast<float>(lines.size()) * 32 + 24, top = kScreenH - 16 - h;
    c.r.rect({kX - kOut, top, kInner + 2 * kOut, h}, hex(0xffd84a), 18);
    for (size_t i = 0; i < lines.size(); ++i) c.text.draw(c.r, loud, kX, top + 12 + static_cast<float>(i) * 32, lines[i], kInner);
    return;
  }
  const gfx::TextStyle st{Font::Regular, 21, kMuted, 30};
  float y = kNoteY;
  for (const auto& line : c.text.wrap(st, kInner, said)) {
    if (y + 30 > kScreenH) break;
    c.text.draw(c.r, st, kX, y, line, kInner);
    y += 30;
  }
}

void SubtitlePanel::draw_language(ui::Ctx& c) const {
  if (!has_language()) return;
  const bool on = part_ == Part::Language;
  const ui::Rect& r = kLanguage;
  if (on) c.r.rect(r, kWhite, 18);
  const Color ink = on ? kBackground : kWhite;
  c.icons.draw(c.r, "voice", {r.x + kOut, r.y + (r.h - 28) / 2, 28, 28}, ink);
  c.text.draw(c.r, {on ? Font::SemiBold : Font::Regular, 25, ink, r.h}, r.x + kOut + 46, r.y, "Spoken language");
  const float right = r.x + r.w - kOut - 26;
  c.icons.draw(c.r, "right", {right, r.y + (r.h - 26) / 2, 26, 26}, ink);
  const gfx::TextStyle st{Font::Regular, 23, on ? kOnWhite : kSoft, r.h};
  const std::string said = subject_.changing_language() ? "Changing…" : subject_.languages().now;
  const float w = std::min(c.text.measure(st, said), 230.f);
  c.text.draw(c.r, st, right - 10 - w, r.y, said, w);
}

std::string SubtitlePanel::none_yet() const {
  const auto& online = subject_.online;
  if (online.getting >= 0) return "Getting them…";
  if (online.failed >= 0) return "That one didn't work";
  switch (online.state) {
    case Online::State::Searching: return "Searching the internet…";
    case Online::State::Done: return online.list.empty() ? "None on the internet either" : "Pick one from the internet";
    case Online::State::Failed: return "The search didn't work";
    case Online::State::Not: break;
  }
  return "No subtitles";
}

void SubtitlePanel::draw_source(ui::Ctx& c) const {
  const int chosen = subject_.chosen();
  const auto& tracks = subject_.tracks();
  const auto* t = chosen >= 0 ? &tracks[static_cast<size_t>(chosen)] : nullptr;
  constexpr float disc = 64;
  ui::Rect card = kSource;
  if (has_language()) card.y += kStep;
  c.r.rect(card, kPanel, 24);
  const ui::Rect d{card.x + 18, card.y + (card.h - disc) / 2, disc, disc};
  c.r.rect(d, t ? kSoft : kButton, disc / 2);
  c.icons.draw(c.r, t ? words(t->source).icon : "off", {d.x + 15, d.y + 15, 34, 34}, t ? kBackground : kSoft);
  const float x = d.x + disc + 20, room = card.x + card.w - 18 - x;
  c.text.draw(c.r, {Font::Regular, 21, kMuted, 28}, x, card.y + 14, t ? "Now showing: " + t->label : tracks.empty() ? "This video has none" : "Now showing", room);
  c.text.draw(c.r, {Font::SemiBold, 26, kWhite, 38}, x, card.y + 42, t ? words(t->source).full : tracks.empty() ? none_yet() : "Subtitles are off", room);
}

void SubtitlePanel::draw_list(ui::Ctx& c) const {
  const auto& tracks = subject_.tracks();
  const auto& online = subject_.online;
  const int chosen = subject_.chosen();
  const float top = list_top();
  c.r.push_clip({kScreenW - kW, top, kW, kListBottom - top});
  for (size_t i = 0; i < rows(); ++i) {
    const ui::Rect r = row(i);
    if (r.y >= kListBottom || r.y + r.h <= top) continue;
    const auto [kind, index] = row_at(i);
    const bool on = part_ == Part::List && i == row_;
    const bool shown = kind == Row::Off ? chosen < 0 : kind == Row::Track && static_cast<int>(index) == chosen;
    // What stands in the row: its icon and name, and in smaller words what is at its right.
    std::string icon = "search", name, more;
    switch (kind) {
      case Row::Search:
        name = online.state == Online::State::Searching ? "Searching the internet…" : online.state == Online::State::Not || online.languages != subject_.look.search ? "Search the internet" : "Search again";
        if (name == "Search again") more = online.state == Online::State::Failed ? "Didn't work" : online.list.empty() ? "Nothing found" : std::to_string(online.list.size()) + " found";
        break;
      case Row::Track: icon = words(tracks[index].source).icon, name = tracks[index].label, more = words(tracks[index].source).brief; break;
      case Row::Off: icon = "off", name = "Off"; break;
      case Row::Find: icon = "internet", name = online.list[index].label; break;
    }
    if (on) c.r.rect(r, kWhite, 18);
    const Color ink = on ? kBackground : shown ? kWhite : kSoft;
    c.icons.draw(c.r, icon, {r.x + kOut, r.y + (r.h - 28) / 2, 28, 28}, ink);
    const float x = r.x + kOut + 28 + 18;
    const gfx::TextStyle st{on || shown ? Font::SemiBold : Font::Regular, 25, ink, r.h}, small{Font::Regular, 21, on ? kOnWhite : kMuted, r.h};
    float right = r.x + r.w - kOut;
    if (kind == Row::Search) {
      const float w = c.text.measure(st, name), left = r.x + r.w - kSearchW, middle = left + (kSearchW - 8) / 2;
      c.text.draw(c.r, st, x, r.y, name, right - x);
      if (online.state == Online::State::Searching) continue;
      if (x + w + 14 < left) c.text.draw(c.r, small, x + w + 14, r.y, more, left - x - w - 14);
      c.icons.draw(c.r, "left", {left, r.y + (r.h - 24) / 2, 24, 24}, ink);
      c.icons.draw(c.r, "right", {left + kSearchW - 32, r.y + (r.h - 24) / 2, 24, 24}, ink);
      c.text.draw_centered(c.r, {Font::Medium, 21, ink, r.h}, middle, r.y, kSearches[static_cast<int>(subject_.look.search)]);
      continue;
    }
    if (kind == Row::Find) {
      const auto& f = online.list[index];
      const bool getting = online.getting == static_cast<int>(index);
      if (f.sure && !getting) c.icons.draw(c.r, "star", {right -= 24, r.y + (r.h - 24) / 2, 24, 24}, ink), right -= 14;
      const float w = c.text.measure(st, name) + 16;
      c.text.draw(c.r, st, x, r.y, name, right - x);
      // Which version it was made for tells them apart.
      if (x + w < right) c.text.draw(c.r, small, x + w, r.y, getting ? "Getting it…" : online.failed == static_cast<int>(index) ? "Didn't work" : f.release, right - x - w);
      continue;
    }
    if (shown) c.icons.draw(c.r, "check", {right -= 26, r.y + (r.h - 26) / 2, 26, 26}, ink), right -= 14;
    // A long name takes the place of these words: the icon says it too.
    if (const float w = c.text.measure(small, more) + 14; !more.empty() && c.text.measure(st, name) <= right - w - x) {
      c.text.draw(c.r, small, right - w + 14, r.y, more);
      right -= w;
    }
    c.text.draw(c.r, st, x, r.y, name, right - x);
  }
  c.r.pop_clip();
  // How far down the list this is, when it is longer than its place.
  if (const float all = static_cast<float>(rows()) * kStep, seen = kListBottom - top; all > seen) {
    const float h = std::max(30.f, seen * seen / all);
    c.r.rect({kScreenW - 14, top + (seen - h) * scroll_.value() / (all - seen), 4, h}, kFaint, 2);
  }
}

void SubtitlePanel::draw_colors(ui::Ctx& c) const {
  part_name(c, kColorsY, "Color");
  const auto& look = subject_.look;
  const size_t shown = color_shown();
  for (size_t i = 0; i < kSwatches; ++i) {
    const ui::Rect d = swatch(i);
    const bool on = part_ == Part::Colors && i == color_, empty = i == kOwn && !look.own && shown != kOwn;
    const Color fill = i < kOwn ? kColors[i].color : empty ? kButton : shown == kOwn ? look.color : *look.own;
    c.r.rect(d, fill, kDot / 2);
    // A dark one would be lost on the panel.
    if (i == kOwn && !empty) c.r.ring(d, kFaint, kDot / 2, 2);
    if (on) ui::focus_ring(c, d, kDot / 2);
    if (i == shown || empty) c.icons.draw(c.r, empty ? "plus" : "check", {d.x + 11, d.y + 11, 26, 26}, ink_on(fill));
    c.text.draw_centered(c.r, {on ? Font::SemiBold : Font::Regular, 19, on || i == shown ? kWhite : kMuted, 26}, d.x + kDot / 2, d.y + kDot + 9, i < kOwn ? kColors[i].name : "Your own");
  }
}

void SubtitlePanel::draw_brightness(ui::Ctx& c) const {
  const bool on = part_ == Part::Brightness, hdr = subject_.hdr();
  const Color ink = on ? kBackground : kWhite;
  if (on) c.r.rect(kBrightness, kWhite, 20);
  const int percent = subject_.look.shown_brightness(hdr);
  const gfx::TextStyle st{Font::SemiBold, 25, ink, 36};
  c.text.draw(c.r, st, kX, kBrightness.y + 12, "Brightness");
  const std::string said = std::to_string(percent) + "%";
  c.text.draw(c.r, st, kX + kInner - c.text.measure(st, said), kBrightness.y + 12, said);
  c.icons.draw(c.r, "left", {kX - 2, kTrack.y - 8, 26, 26}, ink);
  c.icons.draw(c.r, "right", {kX + kInner - 24, kTrack.y - 8, 26, 26}, ink);
  c.r.rect(kTrack, on ? hex(0xcfd4d7) : hex(0x4b5256), 5);
  const float w = kTrack.w * static_cast<float>(percent) / 100;
  c.r.rect({kTrack.x, kTrack.y, w, kTrack.h}, ink, 5);
  c.r.rect({kTrack.x + w - 13, kTrack.y - 8, 26, 26}, ink, 13);
  c.text.draw(c.r, {Font::Regular, 20, on ? kOnWhite : kMuted, 28}, kX, kBrightness.y + 94, hdr ? "For HDR videos. Others keep their own." : "For normal videos. HDR ones keep their own.");
}

void SubtitlePanel::draw_fonts(ui::Ctx& c) const {
  part_name(c, kFontsY, "Font");
  for (size_t i = 0; i < std::size(kFonts); ++i) {
    const ui::Rect r = font_box(i);
    const bool shown = i == static_cast<size_t>(subject_.look.font), on = part_ == Part::Fonts && i == font_;
    c.r.rect(r, shown ? kSoft : kButton, 20);
    if (on) ui::focus_ring(c, r, 20);
    const Color ink = shown ? kBackground : kWhite;
    ui::subtitle_sample(c, static_cast<data::SubtitleFont>(i), ink, r.x + r.w / 2, r.y + 8);
    c.text.draw_centered(c.r, {shown || on ? Font::SemiBold : Font::Regular, 20, ink, 28}, r.x + r.w / 2, r.y + 58, kFonts[i]);
  }
}

void SubtitlePanel::set_brightness(int percent) { subject_.look.shown_brightness(subject_.hdr()) = std::clamp(percent, data::SubtitleLook::kLeast, 100); }

app::Outcome SubtitlePanel::press() {
  app::Outcome out;
  auto& look = subject_.look;
  switch (part_) {
    case Part::Language:
      if (subject_.changing_language()) break;
      picking_ = true;
      out.open = std::make_unique<LanguagePanel>(subject_.languages(), false, subject_.speak);
      break;
    case Part::List:
      if (row_ >= rows()) break;
      switch (const auto [kind, index] = row_at(row_); kind) {
        case Row::Search:
          if (subject_.online.state != Online::State::Searching && subject_.online.getting < 0) subject_.search();
          break;
        case Row::Track: subject_.choose(static_cast<int>(index)); break;
        case Row::Off: subject_.choose(-1); break;
        case Row::Find:
          if (subject_.online.getting < 0) subject_.get(index);
          break;
      }
      break;
    case Part::Colors:
      if (color_ < kOwn) {
        look.color = kColors[color_].color;
        break;
      }
      // It begins with the last one of the owner's, else with the colour in use.
      if (look.own) look.color = *look.own;
      picking_ = true;
      out.open = std::make_unique<ColorPicker>(kW, look.color, [&look](Color chosen) { look.color = chosen, look.own = chosen; });
      break;
    case Part::Fonts: look.font = static_cast<data::SubtitleFont>(font_); break;
    case Part::Brightness: break;
  }
  return out;
}

void SubtitlePanel::move(int down) {
  if (part_ == Part::List) {
    if (down < 0 && row_ == 0) part_ = first_part();
    else if (down < 0) --row_;
    else if (row_ + 1 < rows()) ++row_;
    else part_ = Part::Colors;
    return keep_in_view();
  }
  part_ = static_cast<Part>(std::clamp(static_cast<int>(part_) + down, static_cast<int>(first_part()), static_cast<int>(Part::Fonts)));
  if (part_ == Part::List && !rows()) part_ = down < 0 ? first_part() : Part::Colors;
  // From above it begins at its top, from below at its end.
  if (part_ == Part::List && down > 0) row_ = 0, keep_in_view();
}

void SubtitlePanel::sideways(int way) {
  const auto step = [way](size_t& at, size_t count) { at = static_cast<size_t>(std::clamp(static_cast<int>(at) + way, 0, static_cast<int>(count) - 1)); };
  if (part_ == Part::List && row_ < rows() && row_at(row_).kind == Row::Search && subject_.online.state != Online::State::Searching) {
    // Around: both, Arabic, English.
    constexpr int kinds = static_cast<int>(std::size(kSearches));
    subject_.look.search = static_cast<data::SubtitleSearch>((static_cast<int>(subject_.look.search) + way + kinds) % kinds);
  }
  if (part_ == Part::Colors) step(color_, kSwatches);
  if (part_ == Part::Fonts) step(font_, std::size(kFonts));
  if (part_ == Part::Brightness) set_brightness(subject_.look.shown_brightness(subject_.hdr()) + way * data::SubtitleLook::kStep);
}

bool SubtitlePanel::point(float x, float y) {
  if (has_language() && kLanguage.contains(x, y)) return part_ = Part::Language, true;
  if (y >= list_top() && y < kListBottom)
    for (size_t i = 0; i < rows(); ++i)
      if (row(i).contains(x, y)) return part_ = Part::List, row_ = i, true;
  for (size_t i = 0; i < kSwatches; ++i)
    if (swatch_area(i).contains(x, y)) return part_ = Part::Colors, color_ = i, true;
  for (size_t i = 0; i < std::size(kFonts); ++i)
    if (font_box(i).contains(x, y)) return part_ = Part::Fonts, font_ = i, true;
  if (kBrightness.contains(x, y)) return part_ = Part::Brightness, true;
  return false;
}

app::Outcome SubtitlePanel::input(ui::Ctx&, const platform::Input& in) {
  app::Outcome out;
  if (in.wheel != 0) {
    scroll_.by(in.wheel > 0 ? -2 * kStep : 2 * kStep);
    return out;
  }
  if (in.pointer_moved || in.pointer_click) {
    const bool found = point(in.px, in.py);
    if (!in.pointer_click) return out;
    if (!found) {
      out.close = in.px < kScreenW - kW;
      return out;
    }
    // Beside the search stands which languages it looks for.
    if (const float at = in.px - (kX + kInner + kOut - kSearchW); at > 0 && part_ == Part::List && row_ < rows() && row_at(row_).kind == Row::Search) {
      sideways(at < kSearchW / 2 ? -1 : 1);
      return out;
    }
    if (part_ != Part::Brightness) return press();
    // On the line, that much; on an arrow, one step.
    if (in.px < kTrack.x - 10) sideways(-1);
    else if (in.px > kTrack.x + kTrack.w + 10) sideways(1);
    else set_brightness(static_cast<int>(std::lround((in.px - kTrack.x) / kTrack.w * 100 / data::SubtitleLook::kStep)) * data::SubtitleLook::kStep);
    return out;
  }
  switch (in.action) {
    case Action::Up: move(-1); break;
    case Action::Down: move(1); break;
    case Action::Left: sideways(-1); break;
    case Action::Right: sideways(1); break;
    case Action::Back: out.close = true; break;
    case Action::Ok:
      if (!in.repeat) return press();
      break;
    default: break;
  }
  return out;
}

}  // namespace features
