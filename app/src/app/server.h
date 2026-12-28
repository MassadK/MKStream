// Where the MKStream server is: the helper beside the app on the TV, or the PC. Shared by every part of the app.
#pragma once

#include <cstdint>
#include <string>

namespace app {

struct Server {
  std::string host;
  uint16_t port = 48190;
  // Where the TV's player finds a video: some are sent by the PC itself, and then the whole address is given.
  std::string url(const std::string& path) const;
};

// The helper on the TV, once it answers; no host when it didn't in time.
Server wait_for_helper(uint16_t port);

// From server.json beside the app (written by start.cmd and update.cmd), else MKS_SERVER=host[:port], else a search of the
// TV's own network for a PC answering /api/ping on port 48190.
Server find_server(const std::string& app_dir);

}  // namespace app
