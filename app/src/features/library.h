// Every title of a section in a grid, sorted and filtered; or every one with one person in it.
#pragma once

#include <string>
#include <vector>

#include "app/screen.h"
#include "app/services.h"
#include "data/movies.h"
#include "ui/movies.h"
#include "ui/scroll.h"

namespace features {

class LibraryScreen : public app::Screen {
 public:
  // person: the name of choice.person ("" when the list isn't about someone).
  LibraryScreen(app::Services& svc, data::MovieChoice choice, std::string person);
  const char* name() const override { return "library"; }
  bool menu() const override { return true; }
  void update(ui::Ctx& c) override;
  void draw(ui::Ctx& c) override;
  app::Outcome input(ui::Ctx& c, const platform::Input& in) override;
  void back_on_top() override { load(); }

 private:
  static constexpr size_t kChips = 5, kQuality = 3;
  std::string chip_text(size_t i) const;
  app::Outcome open_filter(size_t chip);
  app::Outcome open_selected();
  void load();
  void ask_filters();
  void select(size_t i);
  ui::Rect cell(size_t i) const;

  app::Services& svc_;
  data::MovieChoice choice_;
  std::string person_;
  data::MovieFilters filters_;
  data::MovieList list_;
  std::string problem_;
  bool loaded_ = false, loading_ = false, asking_filters_ = false;

  bool on_chips_ = false;
  size_t chip_ = 0;
  ui::Rect chips_[kChips]{};
  ui::GridLayout grid_;
  size_t focus_ = 0, top_row_ = 0;
  ui::Scroll scroll_;
  data::MovieCard head_;
  ui::Backdrop backdrop_{620};
  data::Alive alive_;
};

}  // namespace features
