// The Movies section: "Just added" or a genre, each as rows of posters one under the other.
#pragma once

#include <string>
#include <vector>

#include "app/screen.h"
#include "app/services.h"
#include "data/movies.h"
#include "ui/movies.h"
#include "ui/scroll.h"

namespace features {

class MoviesScreen : public app::Screen {
 public:
  explicit MoviesScreen(app::Services& svc) : svc_(svc) { load(); }
  const char* name() const override { return "movies"; }
  bool menu() const override { return true; }
  void update(ui::Ctx& c) override;
  void draw(ui::Ctx& c) override;
  app::Outcome input(ui::Ctx& c, const platform::Input& in) override;
  void back_on_top() override { load(); }  // what was watched meanwhile

 private:
  // Tabs: 0 just added, 1 all movies (its own screen), then the genres.
  std::string tab_name(size_t i) const;
  size_t tab_count() const { return 2 + data_.genres.size(); }
  void lay_out_tabs(ui::Ctx& c);
  app::Outcome press_tab();
  void load();
  void take(data::MovieRows fresh);
  void go_to_row(size_t row);
  const data::MovieCard* selected() const;
  float row_y(size_t row) const;
  app::Outcome open_selected();

  app::Services& svc_;
  data::MovieRows data_;
  std::string genre_;  // the open tab, "" = just added
  std::string problem_;
  bool loaded_ = false, loading_ = false;

  bool on_tabs_ = true;
  size_t tab_ = 0;
  std::vector<ui::Rect> tabs_;  // where each is, before scrolling
  ui::Scroll tabs_scroll_;
  size_t row_ = 0;
  std::vector<ui::Strip> strips_;
  ui::Scroll rows_scroll_;
  data::MovieCard head_;  // what the top of the screen shows
  ui::Backdrop backdrop_;
  data::Alive alive_;
};

}  // namespace features
