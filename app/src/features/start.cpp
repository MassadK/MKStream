#include "features/start.h"

#include "data/http.h"
#include "features/player.h"
#include "features/service_menu.h"

namespace features {

using namespace theme;
using platform::Action;

namespace {
constexpr float kStageH = 810;
constexpr float kDot = 6, kDotGap = 14;
}  // namespace

void StartScreen::load() {
  problem_.clear();
  svc_.worker.post([this, server = svc_.server, alive = alive_.watch()]() -> std::function<void()> {
    http::Client client(server.host, server.port);
    const auto r = client.get("/api/test-video");
    auto video = r.ok() ? data::read_test_video(r.body) : data::TestVideo{};
    return [this, video = std::move(video), alive] {
      if (alive.expired()) return;
      video_ = video;
      if (video_.title.empty()) problem_ = "The PC didn't send the test video. Press OK to try again.";
    };
  });
}

void StartScreen::draw(ui::Ctx& c) {
  ui::stage(c, video_.art.empty() ? nullptr : c.images.get(video_.art + "?w=1440&h=810", 0), kStageH);
  ui::clock(c, kContentRight, 36, 25);
  const std::string title = video_.title.empty() ? "MKStream" : video_.title;
  c.text.draw(c.r, {Font::SemiBold, 84, kWhite}, kContentX - 4, 70, title, 1100);
  float x = kContentX;
  const gfx::TextStyle fact{Font::Regular, 25, kSoft, 38};
  for (const auto& f : video_.facts) {
    if (x > kContentX) {
      c.r.rect({x + kDotGap, 212 + 16, kDot, kDot}, hex(0x70777b), kDot / 2);
      x += 2 * kDotGap + kDot;
    }
    x += c.text.draw(c.r, fact, x, 212, f);
  }
  const gfx::TextStyle body{Font::Regular, 26, kWhite, 39};
  float y = 258;
  for (const auto& line : c.text.wrap(body, 780, problem_.empty() ? (video_.about.empty() ? "Loading…" : video_.about) : problem_)) {
    c.text.draw(c.r, body, kContentX, y, line);
    y += body.line_height;
  }
  y += 28;
  buttons_[0] = ui::button(c, kContentX, y, "play", problem_.empty() ? "Play" : "Try again", focus_ == 0);
  buttons_[1] = ui::button(c, buttons_[0].x + buttons_[0].w + 24, y, "wrench", "LG service menu", focus_ == 1);
  // Only the main screen shows the version.
  c.text.draw(c.r, {Font::Regular, 20, kFaint}, 28, 1034, "v" MKS_VERSION);
}

app::Outcome StartScreen::press() {
  app::Outcome out;
  if (focus_ == 1) out.open = std::make_unique<ServiceMenuScreen>(svc_, false);
  else if (!problem_.empty()) load();
  else if (!video_.title.empty()) out.open = std::make_unique<PlayerScreen>(svc_, video_);
  return out;
}

app::Outcome StartScreen::input(ui::Ctx&, const platform::Input& in) {
  if (in.pointer_moved || in.pointer_click) {
    for (int i = 0; i < 2; ++i)
      if (buttons_[i].contains(in.px, in.py)) {
        focus_ = i;
        if (in.pointer_click) return press();
      }
    return {};
  }
  app::Outcome out;
  switch (in.action) {
    case Action::Left: focus_ = 0; break;
    case Action::Right: focus_ = 1; break;
    case Action::Ok:
      if (!in.repeat) return press();
      break;
    case Action::PlayPause:
    case Action::Play:
      focus_ = 0;
      return press();
    case Action::Back: out.close = true; break;
    default: break;
  }
  return out;
}

}  // namespace features
