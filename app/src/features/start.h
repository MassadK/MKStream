// The first screen of this version: one test video, and the service menu.
#pragma once

#include "app/screen.h"
#include "app/services.h"
#include "data/test_video.h"

namespace features {

class StartScreen : public app::Screen {
 public:
  explicit StartScreen(app::Services& svc) : svc_(svc) { load(); }
  const char* name() const override { return "start"; }
  void draw(ui::Ctx& c) override;
  app::Outcome input(ui::Ctx& c, const platform::Input& in) override;

 private:
  void load();
  app::Outcome press();

  app::Services& svc_;
  data::TestVideo video_;
  std::string problem_;  // why there is no video ("" while it loads or when all is well)
  int focus_ = 0;
  ui::Rect buttons_[2]{};
  data::Alive alive_;
};

}  // namespace features
