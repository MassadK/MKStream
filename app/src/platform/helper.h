// The program beside the app on the TV that talks to Plex (server/, run by the Node packed with it in node/), so that MKStream
// needs nothing but the TV and a Plex server. It lives as long as the app does. A build without it (a desktop) asks the PC.
#pragma once

#include <sys/types.h>

#include <chrono>
#include <cstdint>
#include <string>

namespace platform {

class Helper {
 public:
  static constexpr uint16_t kPort = 48191;  // the PC's is 48190

  ~Helper();
  // Before any other thread of the app: the helper ends with the thread that started it.
  void start(const std::string& app_dir);
  // Once a frame: starts it again when it ended by itself.
  void watch();
  bool there() const { return !dir_.empty(); }

 private:
  void launch();
  std::string dir_;
  pid_t pid_ = -1;
  std::chrono::steady_clock::time_point again_at_;
};

}  // namespace platform
