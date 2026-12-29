#include "features/match.h"

#include <algorithm>

#include "app/request.h"
#include "features/keyboard.h"

namespace features {

using namespace theme;
using platform::Action;

namespace {
constexpr float kW = 860, kX = kScreenW - kW + kPanelPad, kInner = kW - 2 * kPanelPad;
constexpr float kTop = 190, kBottom = 1040;
constexpr float kFirstH = 66, kRowH = 144, kStep = 152;

struct Done {
  bool done = false, gone = false;
};
Done read_done(std::string_view text) {
  const auto doc = json::Doc::parse(text);
  return {doc.root()["done"].boolean(), doc.root()["gone"].boolean()};
}
std::string with_year(const data::Match& m) { return m.name + (m.year.empty() ? "" : " (" + m.year + ")"); }
}  // namespace

MatchPanel::MatchPanel(app::Services& svc, data::MovieCard movie, std::string file_name) : svc_(svc), movie_(std::move(movie)), file_name_(std::move(file_name)) { look(""); }

std::string MatchPanel::api() const { return (movie_.series ? "/api/shows/" : "/api/movies/") + movie_.id; }

void MatchPanel::look(const std::string& name) {
  step_ = Step::Looking;
  typed_ = name;
  problem_.clear();
  app::request<std::vector<data::Match>>(svc_, alive_, {api() + "/matches" + (name.empty() ? "" : "?name=" + http::encode(name))}, data::read_matches,
                                         [this](std::vector<data::Match> found, const std::string& problem) {
                                           found_ = std::move(found);
                                           problem_ = problem;
                                           step_ = Step::List;
                                           scroll_.set_limits(0, std::max(0.f, kFirstH + 14 + static_cast<float>(found_.size()) * kStep - (kBottom - kTop)));
                                           select(found_.empty() ? 0 : 1);
                                           scroll_.jump(0);
                                         });
}

void MatchPanel::apply() {
  step_ = Step::Working;
  const auto& m = found_[row_ - 1];
  app::Ask ask{api() + "/match", "{\"guid\":" + json::quote(m.guid) + ",\"name\":" + json::quote(m.name) + "}", true, 60'000};
  app::request<Done>(svc_, alive_, std::move(ask), read_done, [this, title = with_year(m)](Done d, const std::string& problem) {
    if (!problem.empty()) {
      note_ = "Plex didn't change it. " + problem;
      step_ = Step::List;
      return;
    }
    ended_ = d.gone   ? "Plex already had " + title + " and joined the two."
             : d.done ? "Plex now has it as " + title
                      : "Plex took it over and is still fetching the details of " + title + ".";
  });
}

app::Outcome MatchPanel::poll() {
  app::Outcome out;
  out.note = std::exchange(note_, "");
  if (!ended_) return out;
  out.note = *ended_;
  out.close = true;
  return out;
}

ui::Rect MatchPanel::row(size_t i) const {
  const float y = kTop - scroll_.value();
  if (i == 0) return {kX - 22, y, kInner + 44, kFirstH};
  return {kX - 22, y + kFirstH + 14 + static_cast<float>(i - 1) * kStep, kInner + 44, kRowH};
}

void MatchPanel::select(size_t i) {
  row_ = i;
  const float top = i == 0 ? 0 : kFirstH + 14 + static_cast<float>(i - 1) * kStep, h = i == 0 ? kFirstH : kRowH;
  if (top < scroll_.target()) scroll_.to(i <= 1 ? 0 : top);
  if (top + h > scroll_.target() + kBottom - kTop) scroll_.to(top + h - (kBottom - kTop));
}

void MatchPanel::update(ui::Ctx& c) { scroll_.update(c.dt_ms, 55); }

void MatchPanel::draw(ui::Ctx& c) {
  const float x = ui::side_panel(c, kW, "Fix match");
  c.text.draw(c.r, {Font::Regular, 23, kMuted, 35}, x, 132, "File: " + file_name_, kInner);
  if (step_ == Step::Sure || step_ == Step::Working) return draw_sure(c, x);
  c.r.push_clip({kScreenW - kW, kTop - 4, kW, kBottom - kTop + 8});
  ui::panel_row(c, row(0), "Search by another name", typed_, false, step_ == Step::List && row_ == 0);
  c.icons.draw(c.r, "search", {row(0).x + 22, row(0).y + 20, 26, 26}, step_ == Step::List && row_ == 0 ? kBackground : kSoft);
  if (step_ == Step::Looking || !problem_.empty() || found_.empty()) {
    const gfx::TextStyle st{Font::Regular, 25, kSoft, 39};
    float y = kTop + kFirstH + 40;
    for (const auto& l : c.text.wrap(st, kInner, step_ == Step::Looking ? "Asking Plex what it could be…" : !problem_.empty() ? problem_ : "Plex found nothing. Try another name, with the year after it if you know it.")) {
      c.text.draw(c.r, st, x, y, l);
      y += 39;
    }
  }
  for (size_t i = 0; step_ == Step::List && i < found_.size(); ++i) {
    const ui::Rect r = row(i + 1);
    if (r.y > kBottom || r.y + r.h < kTop) continue;
    const auto& m = found_[i];
    const bool on = row_ == i + 1;
    if (on) c.r.rect(r, kWhite, 22);
    ui::picture(c, data::sized(m.picture, 80, 120), {r.x + 14, r.y + 12, 80, 120}, 10, 1);
    const float tx = r.x + 118, room = r.x + r.w - 22 - tx;
    const gfx::TextStyle now{Font::Medium, 21, on ? kOnWhite : kMuted, 38};
    const float nw = m.current ? c.text.measure(now, "Now") + 16 : 0;
    c.text.draw(c.r, {Font::SemiBold, 25, on ? kBackground : kWhite, 38}, tx, r.y + 14, with_year(m), room - nw);
    if (m.current) c.text.draw(c.r, now, r.x + r.w - 22 - nw + 16, r.y + 14, "Now");
    const gfx::TextStyle about{Font::Regular, 21, on ? kOnWhite : kMuted, 31};
    const auto lines = c.text.wrap(about, room, m.about);
    for (size_t k = 0; k < lines.size() && k < 2; ++k) c.text.draw(c.r, about, tx, r.y + 58 + static_cast<float>(k) * 31, k == 1 && lines.size() > 2 ? lines[k] + "…" : lines[k], room);
  }
  c.r.pop_clip();
}

void MatchPanel::draw_sure(ui::Ctx& c, float x) {
  const auto& m = found_[row_ - 1];
  const ui::Rect p{x, 200, 260, 390};
  ui::picture(c, data::sized(m.picture, p.w, p.h), p, 20, 1);
  const float tx = x + p.w + 36, room = kInner - p.w - 36;
  float y = 200;
  const gfx::TextStyle name{Font::SemiBold, 32, kWhite, 46}, about{Font::Regular, 23, kSoft, 35};
  for (const auto& l : c.text.wrap(name, room, with_year(m))) {
    c.text.draw(c.r, name, tx, y, l);
    y += 46;
  }
  y += 10;
  for (const auto& l : c.text.wrap(about, room, m.about)) {
    if (y + 35 > p.y + p.h) break;
    c.text.draw(c.r, about, tx, y, l);
    y += 35;
  }
  y = 630;
  const gfx::TextStyle st{Font::Regular, 25, kWhite, 39};
  const std::string text = step_ == Step::Working ? "Plex is changing it and fetching the new details. This can take a few seconds…"
                                                  : "Is this the right one? Plex will change its name, poster and details on all your devices. The files themselves stay as they are.";
  for (const auto& l : c.text.wrap(st, kInner, text)) {
    c.text.draw(c.r, st, x, y, l);
    y += 39;
  }
  if (step_ == Step::Working) return;
  answers_[0] = ui::button(c, x, y + 30, "", "Yes, use this one", answer_ == 0);
  answers_[1] = ui::button(c, answers_[0].x + answers_[0].w + 24, y + 30, "", "No, go back", answer_ == 1);
}

app::Outcome MatchPanel::press() {
  app::Outcome out;
  if (step_ == Step::Sure) {
    if (answer_ == 0) apply();
    else step_ = Step::List;
  } else if (step_ == Step::List && row_ == 0) {
    out.open = std::make_unique<Keyboard>("The name, with its year if you know it", typed_.empty() ? movie_.title : typed_, [this](const std::string& text) {
      if (!text.empty()) look(text);
    });
  } else if (step_ == Step::List) {
    if (found_[row_ - 1].current) {
      out.note = "That is what Plex has now.";
    } else {
      step_ = Step::Sure;
      answer_ = 0;
      problem_.clear();
    }
  }
  return out;
}

app::Outcome MatchPanel::input(ui::Ctx&, const platform::Input& in) {
  app::Outcome out;
  if (step_ == Step::Working) return out;  // Plex is at it: the panel closes by itself
  if (in.action == Action::Back) {
    if (step_ == Step::Sure) step_ = Step::List;
    else out.close = true;
    return out;
  }
  if (step_ == Step::Looking) return out;
  if (in.wheel != 0 && step_ == Step::List) scroll_.by(in.wheel > 0 ? -kStep : kStep);
  if (in.pointer_moved || in.pointer_click) {
    if (step_ == Step::Sure) {
      for (int i = 0; i < 2; ++i)
        if (answers_[i].contains(in.px, in.py)) {
          answer_ = i;
          return in.pointer_click ? press() : std::move(out);
        }
      return out;
    }
    if (in.py >= kTop && in.py < kBottom)
      for (size_t i = 0; i <= found_.size(); ++i)
        if (row(i).contains(in.px, in.py)) {
          row_ = i;
          return in.pointer_click ? press() : std::move(out);
        }
    out.close = in.pointer_click && in.px < kScreenW - kW;
    return out;
  }
  switch (in.action) {
    case Action::Left: answer_ = 0; break;
    case Action::Right: answer_ = 1; break;
    case Action::Up:
      if (step_ == Step::List && row_ > 0) select(row_ - 1);
      break;
    case Action::Down:
      if (step_ == Step::List && row_ < found_.size()) select(row_ + 1);
      break;
    case Action::Ok:
      if (!in.repeat) return press();
      break;
    default: break;
  }
  return out;
}

}  // namespace features
