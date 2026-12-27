// Settings: the libraries, the Plex sign-in, LG's service menu and the test video.
#pragma once

#include <optional>

#include "app/screen.h"
#include "app/services.h"
#include "data/video_item.h"

namespace features {

class SettingsScreen : public app::Screen {
 public:
  explicit SettingsScreen(app::Services& svc) : svc_(svc) {}
  const char* name() const override { return "settings"; }
  bool menu() const override { return true; }
  void draw(ui::Ctx& c) override;
  app::Outcome input(ui::Ctx& c, const platform::Input& in) override;
  app::Outcome poll() override;

 private:
  app::Outcome press();
  app::Services& svc_;
  int row_ = 0;
  std::optional<data::VideoItem> video_;  // the test video, once the PC described it
  std::string problem_;
  data::Alive alive_;
};

}  // namespace features
