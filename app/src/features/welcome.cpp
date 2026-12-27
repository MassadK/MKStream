#include "features/welcome.h"

#include <utility>

#include "app/request.h"

namespace features {

using namespace theme;

namespace {
struct Status {
  bool signed_in = false, chosen = false;
};
Status read_status(std::string_view text) {
  const auto doc = json::Doc::parse(text);
  return {doc.root()["signedIn"].boolean(), doc.root()["chosen"].boolean()};
}
}  // namespace

void WelcomeScreen::ask() {
  problem_.clear();
  app::request<Status>(svc_, alive_, {"/api/status"}, read_status, [this](Status s, const std::string& problem) {
    problem_ = problem;
    if (problem.empty()) next_ = !s.signed_in ? app::Section::SignIn : !s.chosen ? app::Section::FirstLibraries : app::Section::Movies;
  });
}

app::Outcome WelcomeScreen::poll() {
  app::Outcome out;
  out.go = std::exchange(next_, std::nullopt);
  return out;
}

void WelcomeScreen::draw(ui::Ctx& c) {
  c.text.draw_centered(c.r, {Font::SemiBold, 84, kWhite}, kScreenW / 2, 430, "MKStream");
  if (!problem_.empty()) c.text.draw_centered(c.r, {Font::Regular, 27, kMuted}, kScreenW / 2, 570, problem_ + " Press OK to try again.");
}

app::Outcome WelcomeScreen::input(ui::Ctx&, const platform::Input& in) {
  app::Outcome out;
  if (in.action == platform::Action::Back) out.leave = true;
  if ((in.action == platform::Action::Ok || in.pointer_click) && !problem_.empty()) ask();
  return out;
}

}  // namespace features
