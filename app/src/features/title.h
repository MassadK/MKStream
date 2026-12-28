// The page a card opens: a movie's or a show's.
#pragma once

#include <memory>

#include "app/screen.h"
#include "app/services.h"
#include "data/movies.h"

namespace features {

std::unique_ptr<app::Screen> title_page(app::Services& svc, const data::MovieCard& card);

}  // namespace features
