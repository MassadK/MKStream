// A title's details at the right: what can be done with it (watched, anime, Fix match), and the whole summary.
#pragma once

#include <string>
#include <vector>

#include "app/screen.h"
#include "app/services.h"
#include "data/movies.h"

namespace features {

// A line that tells the PC to change something.
struct Change {
  std::string name;
  bool chosen = false;     // with a tick
  std::string path, body;  // what is sent
  std::string said;        // the short message after it
};

class TitleDetails : public app::Screen {
 public:
  TitleDetails(app::Services& svc, data::TitlePage page, std::vector<Change> changes) : svc_(svc), page_(std::move(page)), changes_(std::move(changes)) {}
  const char* name() const override { return "details"; }
  bool overlay() const override { return true; }
  void draw(ui::Ctx& c) override;
  app::Outcome input(ui::Ctx& c, const platform::Input& in) override;

 private:
  app::Outcome press();
  size_t rows() const { return changes_.size() + 1; }  // Fix match is the last
  app::Services& svc_;
  data::TitlePage page_;
  std::vector<Change> changes_;
  size_t row_ = 0;
};

}  // namespace features
