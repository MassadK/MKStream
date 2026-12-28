#include "features/title.h"

#include "features/movie.h"
#include "features/show.h"

namespace features {

std::unique_ptr<app::Screen> title_page(app::Services& svc, const data::MovieCard& card) {
  if (card.series) return std::make_unique<ShowScreen>(svc, card);
  return std::make_unique<MovieScreen>(svc, card);
}

}  // namespace features
