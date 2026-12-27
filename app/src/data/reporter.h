// Sends the app's log and measurement lines to the PC every few seconds (/api/tv/report), and pictures of
// the screen (/api/tv/shot), on its own thread so a slow PC never holds up a frame.
#pragma once

#include <condition_variable>
#include <mutex>
#include <string>
#include <thread>
#include <vector>

namespace data {

class Reporter {
 public:
  Reporter(std::string host, uint16_t port);
  ~Reporter();
  // A PNG of the screen, sent as soon as possible.
  void shot(std::string name, std::vector<uint8_t> png);
  void flush_now();

 private:
  void run();
  std::string host_;
  uint16_t port_;
  std::thread thread_;
  std::mutex mu_;
  std::condition_variable cv_;
  bool stop_ = false, now_ = false;
  std::vector<std::pair<std::string, std::vector<uint8_t>>> shots_;
  std::vector<std::string> unsent_;
};

}  // namespace data
