// One show, filling the screen: what to watch next, its seasons and their episodes, and further down its people and
// extras.
#pragma once

#include <optional>
#include <string>
#include <utility>
#include <vector>

#include "app/screen.h"
#include "app/services.h"
#include "data/shows.h"
#include "data/video_item.h"
#include "ui/movies.h"
#include "ui/scroll.h"

namespace features {

class ShowScreen : public app::Screen {
 public:
  // card: what the screen before already knew, shown until the page comes.
  ShowScreen(app::Services& svc, data::MovieCard card);
  const char* name() const override { return "show"; }
  void update(ui::Ctx& c) override;
  void draw(ui::Ctx& c) override;
  app::Outcome input(ui::Ctx& c, const platform::Input& in) override;
  app::Outcome poll() override;
  void back_on_top() override { load(); }

 private:
  // From top to bottom. Cast and extras are on the second view.
  enum Part { kButtons, kSeasons, kEpisodes, kCast, kExtras, kParts };
  enum class Btn { Play, Restart, TrueHd, DolbyVision, Language, Trailer, Info };
  struct Button {
    Btn id;
    ui::Rect box;
  };
  bool has(Part p) const;
  const char* hint(Btn b) const;  // what a button does, beside the row when its label can't say it
  float part_y(Part p) const;  // where its row starts, scrolled
  ui::Strip& strip(Part p) { return p == kEpisodes ? episodes_ : p == kCast ? cast_ : extras_; }
  void go_to(Part p);
  void load();
  void take(data::ShowPage fresh);
  void choose_season(size_t season, size_t episode);
  // What to play: an address of the PC that describes it.
  void play(const std::string& path, bool from_start);
  void lay_out_seasons(ui::Ctx& c);
  app::Outcome press_button(Btn b);
  app::Outcome press();
  app::Outcome details();
  void draw_top(ui::Ctx& c);
  void draw_seasons(ui::Ctx& c);
  void draw_episodes(ui::Ctx& c);
  void draw_below(ui::Ctx& c);

  app::Services& svc_;
  data::ShowPage page_;
  bool loaded_ = false, loading_ = false;
  std::string problem_, note_;
  std::vector<Button> buttons_;
  size_t button_ = 0;
  Part part_ = kButtons;
  size_t season_ = 0;
  std::vector<ui::Rect> tabs_;  // the seasons' names, before scrolling sideways
  ui::Scroll tabs_scroll_;
  ui::Strip episodes_, cast_, extras_;
  ui::Scroll scroll_;
  ui::Backdrop backdrop_{theme::kScreenH};
  bool starting_ = false;
  std::optional<std::pair<data::VideoItem, int64_t>> video_;  // ready to play, and from where
  data::Alive alive_;
};

}  // namespace features
