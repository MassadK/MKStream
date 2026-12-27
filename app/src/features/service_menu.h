// The "LG service menu" dialog: In Start or Ez Adjust. The PC opens it over its own connection to the TV, because
// that can also enter LG's code and listen for the red button that comes back. Without the PC's help the app asks the TV
// itself, and both are left to the person.
#pragma once

#include <utility>

#include "app/screen.h"
#include "app/services.h"
#include "platform/service_menu.h"

namespace features {

class ServiceMenuScreen : public app::Screen {
 public:
  // paused_video: the dialog sits over a paused video, and says so.
  ServiceMenuScreen(app::Services& svc, bool paused_video) : svc_(svc), paused_video_(paused_video) {}
  const char* name() const override { return "service menu"; }
  bool overlay() const override { return true; }
  void draw(ui::Ctx& c) override;
  app::Outcome input(ui::Ctx& c, const platform::Input& in) override;
  app::Outcome poll() override {
    app::Outcome out;
    out.note = std::exchange(note_, "");
    return out;
  }

 private:
  void open(int row);
  void ask_tv(platform::ServiceMenu menu, const std::string& pc_why);
  static ui::Rect row_box(int i);

  app::Services& svc_;
  bool paused_video_;
  int row_ = 0;
  bool asking_ = false;
  std::string note_;
  data::Alive alive_;
};

}  // namespace features
