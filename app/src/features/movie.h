// One movie, filling the screen: playing it, and further down its people, extras, file and collection.
#pragma once

#include <optional>
#include <string>
#include <vector>

#include "app/screen.h"
#include "app/services.h"
#include "data/movies.h"
#include "data/video_item.h"
#include "ui/movies.h"
#include "ui/scroll.h"

namespace features {

class MovieScreen : public app::Screen {
 public:
  // card: what the screen before already knew, shown until the page comes.
  MovieScreen(app::Services& svc, data::MovieCard card);
  const char* name() const override { return "movie"; }
  void update(ui::Ctx& c) override;
  void draw(ui::Ctx& c) override;
  app::Outcome input(ui::Ctx& c, const platform::Input& in) override;
  app::Outcome poll() override;
  void back_on_top() override { load(); }

 private:
  // From top to bottom. The buttons are on the first view, the others on the second.
  enum Part { kButtons, kCast, kExtras, kCollection, kParts };
  enum class Btn { Play, Restart, TrueHd, DolbyVision, Language, Trailer, Info };
  struct Button {
    Btn id;
    ui::Rect box;
  };
  bool has(Part p) const;
  const char* hint(Btn b) const;  // what a button does, beside the row when its label can't say it
  float part_y(Part p) const;  // where its row starts, scrolled
  void go_to(Part p);
  void load();
  void play(const std::string& extra, bool from_start);
  app::Outcome press_button(Btn b);
  app::Outcome press();
  void draw_top(ui::Ctx& c);
  void draw_below(ui::Ctx& c);

  app::Services& svc_;
  data::MoviePage page_;
  bool loaded_ = false, loading_ = false;
  std::string problem_, note_;
  std::vector<Button> buttons_;
  size_t button_ = 0;
  Part part_ = kButtons;
  ui::Strip strips_[kParts];
  ui::Scroll scroll_;
  ui::Backdrop backdrop_{theme::kScreenH};
  bool starting_ = false;
  std::optional<std::pair<data::VideoItem, int64_t>> video_;  // ready to play, and from where
  data::Alive alive_;
};

}  // namespace features
