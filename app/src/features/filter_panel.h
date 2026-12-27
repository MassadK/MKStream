// "Sort and filter", sliding over the full list. Nothing changes in the list until "Show".
#pragma once

#include <functional>
#include <string>
#include <vector>

#include "app/screen.h"
#include "app/services.h"
#include "data/movies.h"
#include "ui/scroll.h"

namespace features {

class FilterPanel : public app::Screen {
 public:
  // group: where it opens (0 sort, 1 genre, 2 year, 3 quality, 4 watched).
  FilterPanel(app::Services& svc, data::MovieFilters filters, data::MovieChoice choice, size_t group, std::function<void(const data::MovieChoice&)> done);
  const char* name() const override { return "filters"; }
  bool overlay() const override { return true; }
  void update(ui::Ctx& c) override;
  void draw(ui::Ctx& c) override;
  app::Outcome input(ui::Ctx& c, const platform::Input& in) override;

 private:
  enum Group : size_t { kSort, kGenre, kYear, kQuality, kWatched, kButtons };
  struct Item {
    size_t group;
    std::string value, name;  // value "": all of them
  };
  bool chosen(const Item& i) const;
  void lay_out(ui::Ctx& c);
  app::Outcome press();
  void count();
  ui::Rect on_screen(size_t i) const;

  app::Services& svc_;
  data::MovieChoice choice_;
  std::function<void(const data::MovieChoice&)> done_;
  std::vector<Item> items_;
  std::vector<ui::Rect> rects_;      // before scrolling; the two buttons after everything else
  float heads_[kButtons]{};          // each group's name
  size_t focus_ = 0;
  int total_ = -1;                   // how many movies fit, -1 while asking
  bool follow_ = true;               // the selected one stays in view (not while the wheel scrolls)
  ui::Scroll scroll_;
  data::Alive alive_;
};

}  // namespace features
