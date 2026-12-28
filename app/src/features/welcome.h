// The first thing after the PC is found: asks it whether Plex is connected and libraries were chosen, and goes on.
// Also between two Plex servers: the PC goes over to the other one first.
#pragma once

#include <optional>
#include <string>
#include <utility>

#include "app/screen.h"
#include "app/services.h"

namespace features {

class WelcomeScreen : public app::Screen {
 public:
  explicit WelcomeScreen(app::Services& svc) : svc_(svc) { ask(); }
  WelcomeScreen(app::Services& svc, data::PlexServer server, app::Section then) : svc_(svc), server_(std::move(server)), then_(then) { change(); }
  const char* name() const override { return "welcome"; }
  void draw(ui::Ctx& c) override;
  app::Outcome input(ui::Ctx& c, const platform::Input& in) override;
  app::Outcome poll() override;

 private:
  void change();
  void ask();
  app::Services& svc_;
  data::PlexServer server_;  // the one to go over to, no id for none
  app::Section then_ = app::Section::Movies;
  std::optional<app::Section> next_;
  std::string problem_;
  data::Alive alive_;
};

}  // namespace features
