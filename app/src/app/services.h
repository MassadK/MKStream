// What every screen may use. One of each for the whole app.
#pragma once

#include "app/server.h"
#include "data/worker.h"
#include "platform/video.h"

namespace app {

struct Services {
  Server server;            // where the PC is
  data::Worker worker{3};   // requests to the PC
  platform::Video video;    // the TV has one video plane, so one player; it outlives every screen that uses it
};

}  // namespace app
