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

void WelcomeScreen::change() {
  problem_.clear();
  // In order: after the place in a video that was just left reached the server it is on.
  app::request<bool>(svc_, alive_, {"/api/servers", "{\"id\":" + json::quote(server_.id) + "}", true}, [](std::string_view) { return true; }, [this](bool, const std::string& problem) {
    problem_ = problem;
    if (problem.empty()) ask();
  });
}

void WelcomeScreen::ask() {
  problem_.clear();
  app::request<Status>(svc_, alive_, {"/api/status"}, read_status, [this](Status s, const std::string& problem) {
    problem_ = problem;
    if (problem.empty()) next_ = !s.signed_in ? app::Section::SignIn : !s.chosen ? app::Section::FirstLibraries : then_;
  });
}

app::Outcome WelcomeScreen::poll() {
  app::Outcome out;
  out.go = std::exchange(next_, std::nullopt);
  return out;
}

void WelcomeScreen::draw(ui::Ctx& c) {
  ui::app_name(c, (kScreenW - ui::app_name_width(100)) / 2, 440, 100);
  if (problem_.empty() && !server_.id.empty()) c.text.draw_centered(c.r, {Font::Regular, 27, kMuted}, kScreenW / 2, 570, "Opening " + server_.name + "…");
  if (!problem_.empty()) c.text.draw_centered(c.r, {Font::Regular, 27, kMuted}, kScreenW / 2, 570, problem_ + " Press OK to try again.");
}

app::Outcome WelcomeScreen::input(ui::Ctx&, const platform::Input& in) {
  app::Outcome out;
  if (in.action == platform::Action::Back) out.leave = true;
  if ((in.action == platform::Action::Ok || in.pointer_click) && !problem_.empty()) server_.id.empty() ? ask() : change();
  return out;
}

}  // namespace features
