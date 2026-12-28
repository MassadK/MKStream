// The Movies section: rows of posters one under the other (going on, new, then each genre), and the way to the full
// list.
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
  void draw_all_button(ui::Ctx& c);
  app::Outcome open_all();
  void load();
  void take(data::MovieRows fresh);
  void go_to_row(size_t row);
  const data::MovieCard* selected() const;
  float row_y(size_t row) const;
  app::Outcome open_selected();

  app::Services& svc_;
  data::MovieRows data_;
  std::string problem_;
  bool loaded_ = false, loading_ = false;

  bool on_all_ = true;  // "All movies", at the right above the rows
  ui::Rect all_{};
  size_t row_ = 0;
  std::vector<ui::Strip> strips_;
  ui::Scroll rows_scroll_;
  data::MovieCard head_;  // what the top of the screen shows
  ui::Backdrop backdrop_;
  data::Alive alive_;
};

}  // namespace features
