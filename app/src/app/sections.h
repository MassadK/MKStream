// The first screen of each section.
#pragma once

#include <memory>

#include "app/screen.h"
#include "app/services.h"

namespace app {

std::unique_ptr<Screen> make_section(Services& svc, Section which);
// Has the PC go over to another Plex server, then opens this section of it.
std::unique_ptr<Screen> make_opening(Services& svc, const data::PlexServer& server, Section then);

}  // namespace app
