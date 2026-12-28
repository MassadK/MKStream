// Choosing which Plex libraries MKStream shows, and which of them are anime. Each change is kept at once.
#pragma once

#include <vector>

#include "app/screen.h"
#include "app/services.h"
#include "data/movies.h"
#include "ui/scroll.h"

namespace features {

class LibrariesScreen : public app::Screen {
 public:
  // first: before anything is shown, with a button to go on. Otherwise opened from Settings.
  LibrariesScreen(app::Services& svc, bool first) : svc_(svc), first_(first) { load(); }
  const char* name() const override { return "libraries"; }
  // With two servers it is no dead end: the menu leads back to the other one.
  bool menu() const override { return first_ && svc_.plex_servers.size() > 1; }
  void update(ui::Ctx& c) override;
  void draw(ui::Ctx& c) override;
  app::Outcome input(ui::Ctx& c, const platform::Input& in) override;

 private:
  void load();
  void press();
  app::Outcome done();
  ui::Rect row(size_t i) const;
  ui::Rect switch_box(size_t i, int column) const;

  app::Services& svc_;
  bool first_;
  std::vector<data::Library> all_;
  std::string problem_;
  bool loaded_ = false;
  size_t row_ = 0;  // all_.size() = the button
  int column_ = 0;  // 0 show, 1 anime
  bool follow_ = true;  // the selected row stays in view (not while the wheel scrolls)
  ui::Rect button_;
  ui::Scroll scroll_;
  data::Alive alive_;
};

}  // namespace features
