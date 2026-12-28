// A movie's details at the right: marking it watched, whether it is anime, Fix match, and the whole summary.
#pragma once

#include <string>

#include "app/screen.h"
#include "app/services.h"
#include "data/movies.h"

namespace features {

class MovieDetails : public app::Screen {
 public:
  MovieDetails(app::Services& svc, data::MoviePage page) : svc_(svc), page_(std::move(page)) {}
  const char* name() const override { return "details"; }
  bool overlay() const override { return true; }
  void draw(ui::Ctx& c) override;
  app::Outcome input(ui::Ctx& c, const platform::Input& in) override;

 private:
  app::Outcome press();
  app::Services& svc_;
  data::MoviePage page_;
  int row_ = 0;
};

}  // namespace features
