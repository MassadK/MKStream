// Plex's "Fix match": which movie or show it really is. Looking changes nothing; the choice is confirmed first, because it
// changes it in Plex for every device.
#pragma once

#include <optional>
#include <string>
#include <vector>

#include "app/screen.h"
#include "app/services.h"
#include "data/movies.h"
#include "ui/movies.h"
#include "ui/scroll.h"

namespace features {

class MatchPanel : public app::Screen {
 public:
  MatchPanel(app::Services& svc, data::MovieCard movie, std::string file_name);
  const char* name() const override { return "match"; }
  bool overlay() const override { return true; }
  void update(ui::Ctx& c) override;
  void draw(ui::Ctx& c) override;
  app::Outcome input(ui::Ctx& c, const platform::Input& in) override;
  app::Outcome poll() override;

 private:
  enum class Step { Looking, List, Sure, Working };
  std::string api() const;
  void look(const std::string& name);
  void apply();
  app::Outcome press();
  void draw_sure(ui::Ctx& c, float x);
  ui::Rect row(size_t i) const;  // 0 = another name, then the matches
  void select(size_t i);

  app::Services& svc_;
  data::MovieCard movie_;
  std::string file_name_, typed_, problem_;
  Step step_ = Step::Looking;
  std::vector<data::Match> found_;
  size_t row_ = 0;
  int answer_ = 0;  // 0 use it, 1 not
  ui::Rect answers_[2]{};
  ui::Scroll scroll_;
  std::optional<std::string> ended_;  // done: what to say
  std::string note_;
  data::Alive alive_;
};

}  // namespace features
