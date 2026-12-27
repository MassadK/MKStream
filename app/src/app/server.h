// Where the MKStream server is (the PC), shared by every part of the app.
#pragma once

#include <cstdint>
#include <string>

namespace app {

struct Server {
  std::string host;
  uint16_t port = 48190;
};

// From server.json beside the app (written by update.cmd), else MKS_SERVER=host[:port], else a search of the
// TV's own network for a PC answering /api/ping on port 48190.
Server find_server(const std::string& app_dir);

}  // namespace app
