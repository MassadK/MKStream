// Connecting to Plex: a code to type at plex.tv/link on a phone or PC. The PC does the talking and keeps the sign-in.
#pragma once

#include "app/screen.h"
#include "app/services.h"

namespace features {

class SignInScreen : public app::Screen {
 public:
  explicit SignInScreen(app::Services& svc) : svc_(svc) { start(); }
  const char* name() const override { return "sign-in"; }
  void update(ui::Ctx& c) override;
  void draw(ui::Ctx& c) override;
  app::Outcome input(ui::Ctx& c, const platform::Input& in) override;
  app::Outcome poll() override;

 private:
  void start();
  void check();
  app::Services& svc_;
  std::string code_, problem_;
  bool done_ = false, asking_ = false;
  float asked_at_ = 0;
  data::Alive alive_;
};

}  // namespace features
