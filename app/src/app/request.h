// Asking the PC for something from a screen: the request runs on a worker, the answer comes back on the main thread, and
// only while the screen is still open.
#pragma once

#include <functional>
#include <string>
#include <string_view>
#include <utility>

#include "app/services.h"
#include "data/http.h"
#include "data/json.h"

namespace app {

// Why a request failed, in words for the screen.
inline std::string why(const http::Response& r) {
  const auto doc = json::Doc::parse(r.body);
  const std::string said = doc.root()["error"].str();
  if (!said.empty()) return said;
  return r.status ? "The PC answered " + std::to_string(r.status) + "." : "The PC isn't answering. Is MKStream running there?";
}

struct Ask {
  std::string path;
  std::string body = {};    // not empty: a POST
  bool in_order = false;    // after everything the app told the PC before (a change, the place in a movie)
  int timeout_ms = 30'000;  // Plex wakes sleeping drives
};

// read: the answer's text into a T. done(T, problem): problem is "" when all went well.
template <class T>
void request(Services& svc, const data::Alive& alive, Ask ask, T (*read)(std::string_view), std::function<void(T, const std::string&)> done) {
  auto& worker = ask.in_order ? svc.orderly : svc.worker;
  worker.post([ask = std::move(ask), read, done = std::move(done), server = svc.server, still = alive.watch()]() -> std::function<void()> {
    if (still.expired()) return {};
    http::Client client(server.host, server.port, ask.timeout_ms);
    const auto r = ask.body.empty() ? client.get(ask.path) : client.post(ask.path, ask.body);
    const std::string problem = r.ok() ? "" : why(r);
    return [done, still, problem, value = r.ok() ? read(r.body) : T{}] {
      if (!still.expired()) done(value, problem);
    };
  });
}

// Tells the PC something nobody waits for: it is sent even when the screen closes, or the app.
inline void tell(Services& svc, std::string path, std::string body) {
  svc.orderly.post([path = std::move(path), body = std::move(body), server = svc.server]() -> std::function<void()> {
    http::Client(server.host, server.port).post(path, body);
    return {};
  });
}

}  // namespace app
