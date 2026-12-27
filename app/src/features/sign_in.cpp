#include "features/sign_in.h"

#include "app/request.h"

namespace features {

using namespace theme;

namespace {
constexpr float kEveryMs = 3000;
struct Answer {
  std::string code;
  bool done = false, expired = false;
};
Answer read_answer(std::string_view text) {
  const auto doc = json::Doc::parse(text);
  return {doc.root()["code"].str(), doc.root()["done"].boolean(), doc.root()["expired"].boolean()};
}
}  // namespace

void SignInScreen::start() {
  code_.clear();
  problem_.clear();
  app::request<Answer>(svc_, alive_, {"/api/plex/sign-in", "{}"}, read_answer, [this](Answer a, const std::string& problem) {
    code_ = a.code;
    problem_ = problem;
  });
}

void SignInScreen::check() {
  asking_ = true;
  app::request<Answer>(svc_, alive_, {"/api/plex/sign-in"}, read_answer, [this](Answer a, const std::string& problem) {
    asking_ = false;
    done_ = a.done;
    if (!problem.empty()) {
      code_.clear();
      problem_ = problem;
    } else if (a.expired) {
      start();
    }
  });
}

void SignInScreen::update(ui::Ctx& c) {
  if (code_.empty() || asking_ || done_ || c.now_ms - asked_at_ < kEveryMs) return;
  asked_at_ = c.now_ms;
  check();
}

app::Outcome SignInScreen::poll() {
  app::Outcome out;
  if (done_) out.go = app::Section::Welcome;
  return out;
}

void SignInScreen::draw(ui::Ctx& c) {
  const float mid = kScreenW / 2;
  c.text.draw_centered(c.r, {Font::SemiBold, 64, kWhite}, mid, 200, "Connect to Plex");
  const gfx::TextStyle line{Font::Regular, 28, kSoft, 44};
  if (!problem_.empty()) {
    float y = 440;
    for (const auto& l : c.text.wrap(line, 1100, problem_)) {
      c.text.draw_centered(c.r, line, mid, y, l);
      y += 44;
    }
    ui::button(c, mid - 90, y + 40, "", "Try again", true);
    return;
  }
  c.text.draw_centered(c.r, line, mid, 330, "On your phone or PC, open");
  c.text.draw_centered(c.r, {Font::SemiBold, 46, kWhite}, mid, 380, "plex.tv/link");
  c.text.draw_centered(c.r, line, mid, 460, "Sign in with your Plex account and type this code:");
  constexpr float kBox = 130, kGap = 22;
  const size_t n = code_.empty() ? 4 : code_.size();
  float x = mid - (static_cast<float>(n) * (kBox + kGap) - kGap) / 2;
  for (size_t i = 0; i < n; ++i, x += kBox + kGap) {
    c.r.rect({x, 550, kBox, 160}, kPanel, 26);
    if (i < code_.size()) c.text.draw_centered(c.r, {Font::SemiBold, 84, kWhite, 160}, x + kBox / 2, 550, std::string(1, code_[i]));
  }
  c.text.draw_centered(c.r, {Font::Regular, 24, kMuted}, mid, 770, code_.empty() ? "Getting a code…" : "This screen goes on by itself once the code is typed.");
}

app::Outcome SignInScreen::input(ui::Ctx&, const platform::Input& in) {
  app::Outcome out;
  if (in.action == platform::Action::Back) out.leave = true;
  if ((in.action == platform::Action::Ok || in.pointer_click) && !problem_.empty()) start();
  return out;
}

}  // namespace features
