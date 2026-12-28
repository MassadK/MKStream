#include "features/libraries.h"

#include <algorithm>

#include "app/request.h"

namespace features {

using namespace theme;
using platform::Action;

namespace {
constexpr float kTop = 262, kRowH = 104, kStep = 116, kViewH = 660;
constexpr float kShowX = 1290, kAnimeX = 1590, kColumnW = 250;
}  // namespace

void LibrariesScreen::load() {
  problem_.clear();
  app::request<std::vector<data::Library>>(svc_, alive_, {"/api/libraries", "", true}, data::read_libraries, [this](std::vector<data::Library> all, const std::string& problem) {
    all_ = std::move(all);
    problem_ = problem;
    loaded_ = true;
    scroll_.set_limits(0, std::max(0.f, static_cast<float>(all_.size()) * kStep - kViewH));
  });
}

ui::Rect LibrariesScreen::row(size_t i) const { return {kContentX, kTop + static_cast<float>(i) * kStep - scroll_.value(), kContentW, kRowH}; }
ui::Rect LibrariesScreen::switch_box(size_t i, int column) const {
  const ui::Rect r = row(i);
  return {column ? kAnimeX : kShowX, r.y + 14, kColumnW, r.h - 28};
}

void LibrariesScreen::update(ui::Ctx& c) {
  if (follow_ && row_ < all_.size()) {
    const float y = static_cast<float>(row_) * kStep;
    if (y < scroll_.target()) scroll_.to(y);
    if (y + kStep > scroll_.target() + kViewH) scroll_.to(y + kStep - kViewH);
  }
  scroll_.update(c.dt_ms, 55);
}

void LibrariesScreen::draw(ui::Ctx& c) {
  c.text.draw(c.r, {Font::SemiBold, 64, kWhite}, kContentX - 3, 66, first_ ? "What should MKStream show?" : "Libraries");
  const std::string server = data::chosen_name(svc_.plex_servers);
  c.text.draw(c.r, {Font::Regular, 26, kSoft, 39}, kContentX, 172,
              server.empty() ? "Only the Plex libraries you switch on ever appear in MKStream. Mark the anime ones too."
                             : "These are on " + server + ". Only those you switch on ever appear in MKStream. Mark the anime ones too.",
              kContentW);
  if (!problem_.empty() || !loaded_) {
    c.text.draw(c.r, {Font::Regular, 27, kMuted}, kContentX, 300, loaded_ ? problem_ + " Press OK to try again." : "Asking Plex…");
    return;
  }
  c.r.push_clip({0, kTop - 12, kScreenW, kViewH + 12});
  for (size_t i = 0; i < all_.size(); ++i) {
    const auto& l = all_[i];
    const ui::Rect r = row(i);
    if (r.y > kTop + kViewH || r.y + r.h < kTop) continue;
    c.r.rect(r, hex(0x1b1f21), 26);
    c.text.draw(c.r, {Font::SemiBold, 27, kWhite, 38}, r.x + 34, r.y + 15, l.name, kShowX - r.x - 80);
    c.text.draw(c.r, {Font::Regular, 23, kMuted, 34}, r.x + 34, r.y + 53, data::count_text(l.count) + (l.series ? (l.count == 1 ? " show" : " shows") : l.count == 1 ? " movie" : " movies"));
    for (int k = 0; k < 2; ++k) {
      const ui::Rect b = switch_box(i, k);
      const bool on = row_ == i && column_ == k, set = k ? l.anime : l.shown;
      if (on) c.r.rect(b, kWhite, 22);
      c.text.draw(c.r, {on ? Font::SemiBold : Font::Regular, 25, on ? kBackground : k && !l.shown ? kFaint : kSoft, b.h}, b.x + 24, b.y, k ? "Anime" : "Show");
      ui::toggle(c, b.x + b.w - 74 - 22, b.y + (b.h - 42) / 2, set, on);
    }
  }
  c.r.pop_clip();
  if (first_) button_ = ui::button(c, kContentX, kTop + std::min(kViewH, static_cast<float>(all_.size()) * kStep) + 40, "", "Done", row_ == all_.size());
}

void LibrariesScreen::press() {
  auto& l = all_[row_];
  if (column_ == 0) {
    l.shown = !l.shown;
    if (!l.shown) l.anime = false;
  } else {
    l.anime = !l.anime;
    if (l.anime) l.shown = true;
  }
  app::tell(svc_, "/api/libraries", data::libraries_choice(all_));
}

app::Outcome LibrariesScreen::done() {
  app::Outcome out;
  if (std::any_of(all_.begin(), all_.end(), [](const auto& l) { return l.shown; })) out.go = app::Section::Movies;
  else out.note = "Switch on at least one library first.";
  return out;
}

app::Outcome LibrariesScreen::input(ui::Ctx&, const platform::Input& in) {
  app::Outcome out;
  if (in.action == Action::Back) {
    if (first_) out.leave = true;
    else out.close = true;
    return out;
  }
  if (menu() && in.action == Action::Left && column_ == 0) {
    out.menu = !in.repeat;
    return out;
  }
  if (!problem_.empty()) {
    if (in.action == Action::Ok || in.pointer_click) load();
    return out;
  }
  if (all_.empty()) return out;
  if (in.wheel != 0) {
    follow_ = false;
    scroll_.by(in.wheel > 0 ? -kStep : kStep);
  }
  if (in.pointer_moved || in.pointer_click) {
    if (first_ && button_.contains(in.px, in.py)) {
      row_ = all_.size();
      return in.pointer_click ? done() : std::move(out);
    }
    if (in.py < kTop || in.py > kTop + kViewH) return out;
    for (size_t i = 0; i < all_.size(); ++i)
      for (int k = 0; k < 2; ++k)
        if (switch_box(i, k).contains(in.px, in.py)) {
          row_ = i;
          column_ = k;
          if (in.pointer_click) press();
          return out;
        }
    return out;
  }
  if (in.action != Action::None) follow_ = true;
  const size_t last = first_ ? all_.size() : all_.size() - 1;
  switch (in.action) {
    case Action::Up: row_ -= row_ > 0; break;
    case Action::Down: row_ += row_ < last; break;
    case Action::Left: column_ = 0; break;
    case Action::Right: column_ = 1; break;
    case Action::Ok:
      if (in.repeat) break;
      if (row_ == all_.size()) return done();
      press();
      break;
    default: break;
  }
  return out;
}

}  // namespace features
