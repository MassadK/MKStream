#include "data/reporter.h"

#include <chrono>

#include "app/log.h"
#include "data/http.h"

namespace data {

Reporter::Reporter(std::string host, uint16_t port) : host_(std::move(host)), port_(port) {
  thread_ = std::thread([this] { run(); });
}

Reporter::~Reporter() {
  {
    std::lock_guard lock(mu_);
    stop_ = true;
  }
  cv_.notify_all();
  thread_.join();
}

void Reporter::shot(std::string name, std::vector<uint8_t> png) {
  {
    std::lock_guard lock(mu_);
    shots_.emplace_back(std::move(name), std::move(png));
    now_ = true;
  }
  cv_.notify_all();
}

void Reporter::flush_now() {
  {
    std::lock_guard lock(mu_);
    now_ = true;
  }
  cv_.notify_all();
}

void Reporter::run() {
  http::Client client(host_, port_, 5000);
  bool last = false;
  while (!last) {
    std::vector<std::pair<std::string, std::vector<uint8_t>>> shots;
    {
      std::unique_lock lock(mu_);
      cv_.wait_for(lock, std::chrono::seconds(5), [&] { return stop_ || now_; });
      last = stop_;
      now_ = false;
      shots.swap(shots_);
    }
    for (auto& line : logx::drain()) unsent_.push_back(std::move(line));
    if (!unsent_.empty()) {
      std::string body;
      for (const auto& l : unsent_) body.append(l).append("\n");
      if (client.post("/api/tv/report", body).ok()) unsent_.clear();
      // Kept while the PC is away, within reason.
      if (unsent_.size() > 3000) unsent_.erase(unsent_.begin(), unsent_.begin() + 1000);
    }
    for (auto& [name, png] : shots) {
      const std::string_view body(reinterpret_cast<const char*>(png.data()), png.size());
      client.post("/api/tv/shot?name=" + http::encode(name), body, "image/png");
    }
  }
}

}  // namespace data
