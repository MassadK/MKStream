// The "LG service menu" dialog: In Start or Ez Adjust. The app asks the TV itself first; when the TV refuses, the PC
// asks over its own connection to the TV.
#pragma once

#include "app/screen.h"
#include "app/services.h"

namespace features {

class ServiceMenuScreen : public app::Screen {
 public:
  // paused_video: the dialog sits over a paused video, and says so.
  ServiceMenuScreen(app::Services& svc, bool paused_video) : svc_(svc), paused_video_(paused_video) {}
  const char* name() const override { return "service menu"; }
  bool overlay() const override { return true; }
  void draw(ui::Ctx& c) override;
  app::Outcome input(ui::Ctx& c, const platform::Input& in) override;
  std::string take_note() override { return std::exchange(note_, {}); }

 private:
  void open(int row);
  void ask_pc(const std::string& key, const std::string& why);
  static ui::Rect row_box(int i);

  app::Services& svc_;
  bool paused_video_;
  int row_ = 0;
  bool asking_ = false;
  std::string note_;
  data::Alive alive_;
};

}  // namespace features
