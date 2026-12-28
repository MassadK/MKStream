// The languages spoken in a video, in a panel at the right: over its page, or in place of the subtitles while it plays.
#pragma once

#include <functional>
#include <string>

#include "app/screen.h"
#include "data/languages.h"
#include "ui/scroll.h"

namespace features {

class LanguagePanel : public app::Screen {
 public:
  // dim: the page behind it goes darker. choose: told only of another language than the one spoken now.
  LanguagePanel(data::Languages languages, bool dim, std::function<void(const std::string&)> choose);
  const char* name() const override { return "language"; }
  bool overlay() const override { return true; }
  void update(ui::Ctx& c) override;
  void draw(ui::Ctx& c) override;
  app::Outcome input(ui::Ctx& c, const platform::Input& in) override;

 private:
  ui::Rect row(size_t i) const;
  void select(size_t i);
  app::Outcome press();

  data::Languages languages_;
  bool dim_;
  std::function<void(const std::string&)> choose_;
  size_t row_ = 0;
  ui::Scroll scroll_;
};

}  // namespace features
