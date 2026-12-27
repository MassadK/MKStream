#include "features/player.h"

#include <algorithm>
#include <cmath>
#include <ctime>
#include <utility>

#include "app/log.h"
#include "app/request.h"
#include "data/seek.h"
#include "features/service_menu.h"
#include "theme/text_util.h"

namespace features {

using namespace theme;
using platform::Action;

namespace {
constexpr float kHideMs = 4000;    // the controls go this long after the last press
constexpr float kCommitMs = 700;   // the video jumps this long after the last left or right
constexpr int64_t kSkipMs = 10'000;
constexpr int64_t kKeyMs = 30'000;  // the remote's rewind and forward keys move at least this far
constexpr float kReportMs = 10'000;
constexpr float kBarY = 808, kBarH = 10;
constexpr float kSubtitleBottom = 1010, kSubtitleBottomControls = 760, kSubtitleBottomMoving = 960;
}  // namespace

PlayerScreen::PlayerScreen(app::Services& svc, data::VideoItem video, int64_t at_ms) : svc_(svc), item_(std::move(video)) {
  for (size_t i = 0; i < buttons().size(); ++i)
    if (buttons()[i].id == Btn::Play) focus_ = i;
  if (!item_.subtitles.empty()) choose_subtitles(0);
  start(at_ms);
}

PlayerScreen::~PlayerScreen() {
  report("stopped");
  svc_.video.stop();
}

// One row, play in the exact middle of the screen.
const std::vector<PlayerScreen::Placed>& PlayerScreen::buttons() {
  constexpr float y = 880, big = 108, small = 76, gap = 20, group = 54, mid = kScreenW / 2;
  constexpr float top = y + (big - small) / 2;
  constexpr float left = mid - big / 2 - gap - small, right = mid + big / 2 + gap;
  static const std::vector<Placed> all = {
      {Btn::Subtitles, {left - group - small, top, small, small}},
      {Btn::Back10, {left, top, small, small}},
      {Btn::Play, {mid - big / 2, y, big, big}},
      {Btn::Forward10, {right, top, small, small}},
      {Btn::Service, {right + small + group, top, small, small}},
  };
  return all;
}

std::string PlayerScreen::label(Btn b) const {
  switch (b) {
    case Btn::Subtitles: return "Subtitles: " + (track_ < 0 ? "off" : item_.subtitles[static_cast<size_t>(track_)].label);
    case Btn::Back10: return "Back 10 seconds";
    case Btn::Play: return svc_.video.playing() ? "Pause" : "Play";
    case Btn::Forward10: return "Forward 10 seconds";
    case Btn::Service: return "LG service menu";
  }
  return "";
}

void PlayerScreen::start(int64_t at_ms) {
  const std::string url = "http://" + svc_.server.host + ":" + std::to_string(svc_.server.port) + item_.path;
  svc_.video.start(url, item_.width, item_.height, at_ms, true);
}

int64_t PlayerScreen::length_ms() const { return item_.duration_ms > 0 ? item_.duration_ms : svc_.video.duration_ms(); }

void PlayerScreen::show(ui::Ctx& c) {
  controls_ = true;
  shown_at_ = c.now_ms;
}

void PlayerScreen::toggle_play() {
  auto& v = svc_.video;
  if (v.failed()) {
    // The TV took the video away (another app needed the player) or it broke: from where it was.
    start(v.position_ms());
  } else if (v.playing()) {
    v.pause();
  } else {
    v.play();
  }
}

void PlayerScreen::nudge(int way, int64_t min_ms, bool repeat, float now) {
  const int64_t length = length_ms();
  if (length <= 0) return;
  streak_ = data::seek_streak(streak_, way == way_, repeat, now - last_nudge_);
  way_ = way;
  last_nudge_ = now;
  step_ = std::max(min_ms, data::seek_step(streak_, length));
  // Never onto the very end: the TV would close the video.
  pending_ = std::clamp<int64_t>(shown_ms() + way * step_, 0, std::max<int64_t>(0, length - 2000));
  pending_at_ = now;
}

void PlayerScreen::seek_to(int64_t ms) {
  pending_ = -1;
  svc_.video.seek(ms);
}

void PlayerScreen::choose_subtitles(int track) {
  track_ = track;
  cues_.clear();
  if (track < 0) return;
  app::request<std::vector<data::Cue>>(svc_, alive_, {item_.subtitles[static_cast<size_t>(track)].path}, data::read_cues, [this, track](std::vector<data::Cue> cues, const std::string& problem) {
    logx::info("subtitles: " + std::to_string(cues.size()) + " lines" + (problem.empty() ? "" : " (" + problem + ")"));
    if (track == track_) cues_ = std::move(cues);
  });
}

void PlayerScreen::report(const char* state) {
  // Not before the picture moved: a video that never started must not lose its place.
  if (item_.progress.empty() || !svc_.video.shown()) return;
  app::tell(svc_, item_.progress, "{\"state\":" + json::quote(state) + ",\"timeMs\":" + std::to_string(svc_.video.position_ms()) + "}");
}

app::Outcome PlayerScreen::poll() {
  app::Outcome out;
  out.close = svc_.video.ended();
  out.note = std::exchange(item_.note, "");
  return out;
}

void PlayerScreen::update(ui::Ctx& c) {
  auto& v = svc_.video;
  if (shown_at_ < 0) shown_at_ = c.now_ms;
  if (pending_ >= 0 && c.now_ms - pending_at_ >= kCommitMs) seek_to(pending_);
  // They stay while the video is paused, loading or moving.
  if (!v.playing() || pending_ >= 0) shown_at_ = std::max(shown_at_, controls_ ? c.now_ms : shown_at_);
  if (v.failed()) show(c);
  if (v.playing() != was_playing_ || (v.playing() && c.now_ms - reported_at_ > kReportMs)) {
    was_playing_ = v.playing();
    reported_at_ = c.now_ms;
    report(was_playing_ ? "playing" : "paused");
  }
  if (controls_ && c.now_ms - shown_at_ > kHideMs) controls_ = false;
}

void PlayerScreen::draw(ui::Ctx& c) {
  const auto& v = svc_.video;
  if (controls_)
    c.r.gradient({0, 0, kScreenW, kScreenH}, ui::Dir::Down,
                 {{0, hex(0x060809, 184)}, {0.24f, hex(0x060809, 0)}, {0.48f, hex(0x060809, 0)}, {0.92f, hex(0x060809, 240)}});
  if (track_ >= 0 && !v.failed()) ui::subtitle(c, data::text_at(cues_, v.position_ms()), controls_ ? kSubtitleBottomControls : pending_ >= 0 ? kSubtitleBottomMoving : kSubtitleBottom);
  if (controls_) draw_controls(c);
  else if (pending_ >= 0) draw_moving_line(c);
  if (v.failed()) {
    c.text.draw_centered(c.r, {Font::SemiBold, 34, kWhite}, kScreenW / 2, 440, "The TV stopped the video. Press Play to go on.");
    c.text.draw_centered(c.r, {Font::Regular, 24, kSoft}, kScreenW / 2, 500, v.state());
  } else if (!v.shown() || v.buffering()) {
    c.text.draw_centered(c.r, {Font::Medium, 28, kWhite}, kScreenW / 2, 500, "Loading…");
  }
}

void PlayerScreen::draw_controls(ui::Ctx& c) {
  const auto& v = svc_.video;
  c.text.draw_centered(c.r, {Font::SemiBold, 54, kWhite}, kScreenW / 2, 48, item_.title);
  ui::clock(c, kBarX + kBarW, 64, 28);

  const int64_t length = length_ms(), at = shown_ms();
  const float share = length > 0 ? std::clamp(static_cast<float>(at) / static_cast<float>(length), 0.f, 1.f) : 0;
  c.r.rect({kBarX, kBarY, kBarW, kBarH}, kWhite.with_alpha(71), kBarH / 2);
  c.r.rect({kBarX, kBarY, kBarW * share, kBarH}, kWhite, kBarH / 2);
  const float knob = on_bar_ ? 32.f : 22.f;
  const ui::Rect k{kBarX + kBarW * share - knob / 2, kBarY + kBarH / 2 - knob / 2, knob, knob};
  if (on_bar_) c.r.rect({k.x - 8, k.y - 8, k.w + 16, k.h + 16}, kWhite.with_alpha(64), knob / 2 + 8);
  c.r.rect(k, kWhite, knob / 2);
  c.text.draw(c.r, {Font::SemiBold, 24, kWhite}, kBarX, kBarY + 26, text::position_text(at));
  if (length > 0) {
    const std::time_t ends = std::time(nullptr) + static_cast<std::time_t>((length - at) / 1000);
    std::tm lt{};
    localtime_r(&ends, &lt);
    const std::string left = text::length_text(length - at) + " left, ends at " + text::clock_text(lt.tm_hour, lt.tm_min);
    const gfx::TextStyle st{Font::Regular, 24, kSoft};
    c.text.draw(c.r, st, kBarX + kBarW - c.text.measure(st, left), kBarY + 26, left);
  }

  for (size_t i = 0; i < buttons().size(); ++i) {
    const auto& [id, box] = buttons()[i];
    const bool on = !on_bar_ && i == focus_;
    const char* icon = id == Btn::Subtitles ? "subtitles" : id == Btn::Service ? "wrench" : v.playing() ? "pause" : "play";
    ui::round_button(c, box, icon, id == Btn::Back10 ? "\xE2\x88\x92" "10" : id == Btn::Forward10 ? "+10" : "", on);
    if (on) c.text.draw_centered(c.r, {Font::Medium, 25, kWhite}, box.x + box.w / 2, 880 + 108 + 10, label(id));
  }
}

void PlayerScreen::draw_moving_line(ui::Ctx& c) {
  const float share = std::clamp(static_cast<float>(pending_) / static_cast<float>(std::max<int64_t>(1, length_ms())), 0.f, 1.f);
  c.r.rect({0, kScreenH - 12, kScreenW, 12}, kWhite.with_alpha(100));
  c.r.rect({0, kScreenH - 12, kScreenW * share, 12}, kWhite);
  const gfx::TextStyle big{Font::SemiBold, 31, kWhite, 62}, small{Font::Regular, 24, kSoft, 62};
  const std::string at = text::position_text(pending_), step = data::step_label(step_) + " steps";
  const float w1 = c.text.measure(big, at), w = w1 + 17 + c.text.measure(small, step) + 56;
  const float x = std::clamp(kScreenW * share - w / 2, 24.f, kScreenW - 24 - w);
  c.r.rect({x, 984, w, 62}, kSheet, 31);
  c.text.draw(c.r, big, x + 28, 984, at);
  c.text.draw(c.r, small, x + 28 + w1 + 17, 984, step);
}

app::Outcome PlayerScreen::press(Btn b, ui::Ctx& c) {
  app::Outcome out;
  switch (b) {
    case Btn::Subtitles: {
      const int count = static_cast<int>(item_.subtitles.size());
      choose_subtitles(track_ + 1 < count ? track_ + 1 : -1);
      break;
    }
    case Btn::Back10:
    case Btn::Forward10:
      if (const int64_t length = length_ms(); length > 0)
        seek_to(std::clamp<int64_t>(shown_ms() + (b == Btn::Forward10 ? kSkipMs : -kSkipMs), 0, std::max<int64_t>(0, length - 2000)));
      break;
    case Btn::Play: toggle_play(); break;
    case Btn::Service:
      // LG's menu may take the TV's player for itself: the video is paused, and Play starts it again
      // from here if it was lost.
      svc_.video.pause();
      out.open = std::make_unique<ServiceMenuScreen>(svc_, true);
      break;
  }
  show(c);
  return out;
}

app::Outcome PlayerScreen::input(ui::Ctx& c, const platform::Input& in) {
  app::Outcome out;
  const ui::Rect bar{kBarX, kBarY - 24, kBarW, kBarH + 48};
  if (in.pointer_moved || in.pointer_click) {
    if (!controls_) {
      if (in.pointer_click) toggle_play();
      return out;
    }
    for (size_t i = 0; i < buttons().size(); ++i)
      if (buttons()[i].box.contains(in.px, in.py)) {
        on_bar_ = false;
        focus_ = i;
        shown_at_ = c.now_ms;
        if (in.pointer_click) return press(buttons()[i].id, c);
        return out;
      }
    if (bar.contains(in.px, in.py)) {
      on_bar_ = true;
      shown_at_ = c.now_ms;
      if (in.pointer_click && length_ms() > 0) seek_to(static_cast<int64_t>(static_cast<float>(length_ms()) * std::clamp((in.px - kBarX) / kBarW, 0.f, 1.f)));
      return out;
    }
    if (in.pointer_click) controls_ = false;
    else shown_at_ = c.now_ms;
    return out;
  }

  switch (in.action) {
    case Action::None: return out;
    case Action::Back:
      if (controls_ && !svc_.video.failed()) controls_ = false;
      else out.close = true;
      return out;
    case Action::PlayPause:
      if (!in.repeat) toggle_play();
      break;
    case Action::Play:
      if (!svc_.video.playing()) toggle_play();
      break;
    case Action::Pause:
    case Action::Stop:
      if (svc_.video.playing()) toggle_play();
      break;
    case Action::Rewind:
    case Action::Forward: nudge(in.action == Action::Forward ? 1 : -1, kKeyMs, in.repeat, c.now_ms); break;
    case Action::Left:
    case Action::Right: {
      const int way = in.action == Action::Right ? 1 : -1;
      if (!controls_ || on_bar_) nudge(way, 0, in.repeat, c.now_ms);
      else if (way < 0 && focus_ > 0) --focus_;
      else if (way > 0 && focus_ + 1 < buttons().size()) ++focus_;
      break;
    }
    case Action::Up:
    case Action::Down:
      if (controls_) {
        on_bar_ = in.action == Action::Up;
      } else {
        on_bar_ = pending_ >= 0;  // in the middle of a move, on the bar
        for (size_t i = 0; i < buttons().size(); ++i)
          if (buttons()[i].id == Btn::Play) focus_ = i;
        show(c);
      }
      break;
    case Action::Ok:
      if (in.repeat) return out;
      if (!controls_) toggle_play();
      else if (on_bar_) {
        if (pending_ >= 0) seek_to(pending_);
      } else return press(buttons()[focus_].id, c);
      break;
    default: return out;
  }
  if (controls_) shown_at_ = c.now_ms;
  return out;
}

}  // namespace features
