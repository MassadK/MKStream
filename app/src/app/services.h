// What every screen may use. One of each for the whole app.
#pragma once

#include <vector>

#include "app/server.h"
#include "data/plex_servers.h"
#include "data/worker.h"
#include "platform/video.h"

namespace app {

struct Services {
  Server server;                   // where the PC is
  std::vector<data::PlexServer> plex_servers;  // what the menu offers
  data::Worker worker{3};          // requests to the PC
  data::Worker orderly{1, 1500};   // the ones that must follow each other: changes, and what is read after them
  platform::Video video;           // the TV has one video plane, so one player; it outlives every screen that uses it
};

}  // namespace app
