// The first screen of each section.
#pragma once

#include <memory>

#include "app/screen.h"
#include "app/services.h"

namespace app {

std::unique_ptr<Screen> make_section(Services& svc, Section which);

}  // namespace app
