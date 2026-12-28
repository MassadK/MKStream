#include "app/server.h"

#include <arpa/inet.h>
#include <fcntl.h>
#include <ifaddrs.h>
#include <netinet/in.h>
#include <poll.h>
#include <sys/socket.h>
#include <unistd.h>

#include <atomic>
#include <chrono>
#include <cstdlib>
#include <fstream>
#include <sstream>
#include <thread>
#include <vector>

#include "app/log.h"
#include "data/http.h"
#include "data/json.h"

namespace app {
namespace {

bool answers(const std::string& host, uint16_t port) {
  http::Client c(host, port, 1500);
  const auto r = c.get("/api/ping");
  return r.ok() && r.body.find("mkstream") != std::string::npos;
}

// Quick TCP probe: is anything listening there?
bool port_open(uint32_t addr_be, uint16_t port) {
  const int fd = socket(AF_INET, SOCK_STREAM, 0);
  if (fd < 0) return false;
  fcntl(fd, F_SETFL, O_NONBLOCK);
  sockaddr_in sa{};
  sa.sin_family = AF_INET;
  sa.sin_port = static_cast<in_port_t>(htons(port));
  sa.sin_addr.s_addr = addr_be;
  connect(fd, reinterpret_cast<sockaddr*>(&sa), sizeof sa);
  pollfd p{fd, POLLOUT, 0};
  bool ok = poll(&p, 1, 300) == 1;
  if (ok) {
    int err = 0;
    socklen_t len = sizeof err;
    getsockopt(fd, SOL_SOCKET, SO_ERROR, &err, &len);
    ok = err == 0;
  }
  close(fd);
  return ok;
}

std::string search(uint16_t port) {
  ifaddrs* list = nullptr;
  if (getifaddrs(&list) != 0) return {};
  std::vector<uint32_t> nets;
  for (ifaddrs* i = list; i; i = i->ifa_next) {
    if (!i->ifa_addr || i->ifa_addr->sa_family != AF_INET) continue;
    const uint32_t a = ntohl(reinterpret_cast<sockaddr_in*>(i->ifa_addr)->sin_addr.s_addr);
    if ((a >> 24) == 127) continue;
    nets.push_back(a & 0xFFFFFF00u);
  }
  freeifaddrs(list);
  for (const uint32_t net : nets) {
    std::atomic<uint32_t> found{0};
    std::vector<std::thread> probes;
    for (uint32_t part = 0; part < 8; ++part) {
      probes.emplace_back([&, part] {
        for (uint32_t h = 1 + part; h < 255 && !found; h += 8)
          if (port_open(htonl(net | h), port)) found = net | h;
      });
    }
    for (auto& t : probes) t.join();
    if (found) {
      in_addr ia{htonl(found)};
      const std::string host = inet_ntoa(ia);
      if (answers(host, port)) return host;
    }
  }
  return {};
}

}  // namespace

std::string Server::url(const std::string& path) const {
  return path.starts_with("http://") ? path : "http://" + host + ":" + std::to_string(port) + path;
}

Server wait_for_helper(uint16_t port) {
  Server s{"127.0.0.1", port};
  for (int i = 0; i < 60; ++i) {
    if (answers(s.host, port)) return s;
    std::this_thread::sleep_for(std::chrono::milliseconds(250));
  }
  logx::error("the helper on the TV doesn't answer");
  s.host.clear();
  return s;
}

Server find_server(const std::string& app_dir) {
  Server s;
  std::ifstream f(app_dir + "server.json");
  if (f) {
    std::stringstream buf;
    buf << f.rdbuf();
    const auto doc = json::Doc::parse(buf.str());
    s.host = doc.root()["host"].str();
    s.port = static_cast<uint16_t>(doc.root()["port"].integer(48190));
  }
  if (const char* env = std::getenv("MKS_SERVER")) {
    std::string v = env;
    const auto colon = v.find(':');
    s.host = v.substr(0, colon);
    if (colon != std::string::npos) s.port = static_cast<uint16_t>(std::atoi(v.c_str() + colon + 1));
  }
  if (!s.host.empty() && answers(s.host, s.port)) return s;
  logx::info("MKStream server not at '" + s.host + "': searching the home network");
  const std::string found = search(s.port);
  if (!found.empty()) s.host = found;
  return s;
}

}  // namespace app
