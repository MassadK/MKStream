#include "check.h"
#include "data/http.h"

using http::ResponseParser;

TEST("http reads a response with Content-Length, in pieces") {
  ResponseParser p;
  CHECK(p.feed("HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Le") == ResponseParser::State::More);
  CHECK(p.feed("ngth: 5\r\n\r\nhel") == ResponseParser::State::More);
  CHECK(p.feed("lo") == ResponseParser::State::Done);
  CHECK(p.keep_alive());
  const auto r = p.take();
  CHECK_EQ(r.status, 200);
  CHECK_EQ(r.body, std::string("hello"));
  CHECK_EQ(r.content_type, std::string("application/json"));
}

TEST("http reads chunked bodies") {
  ResponseParser p;
  CHECK(p.feed("HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\n4\r\nWiki\r\n5\r") == ResponseParser::State::More);
  CHECK(p.feed("\npedia\r\n0\r\n\r\n") == ResponseParser::State::Done);
  CHECK_EQ(p.take().body, std::string("Wikipedia"));
}

TEST("http reads a body until the connection closes, and refuses non-HTTP") {
  ResponseParser p;
  CHECK(p.feed("HTTP/1.0 404 Not Found\r\n\r\nnope") == ResponseParser::State::More);
  CHECK(p.closed() == ResponseParser::State::Done);
  CHECK(!p.keep_alive());
  CHECK_EQ(p.take().status, 404);
  ResponseParser bad;
  CHECK(bad.feed("SSH-2.0-dropbear\r\n\r\n") == ResponseParser::State::Bad);
}

TEST("http encodes query values") { CHECK_EQ(http::encode("/library/metadata/1/thumb 2"), std::string("%2Flibrary%2Fmetadata%2F1%2Fthumb%202")); }

#include <netinet/in.h>
#include <sys/socket.h>
#include <unistd.h>

#include <atomic>
#include <chrono>
#include <thread>

TEST("http doesn't send a request twice when the PC is slow to answer on a kept-alive connection") {
  const int ls = socket(AF_INET, SOCK_STREAM, 0);
  sockaddr_in sa{};
  sa.sin_family = AF_INET;
  sa.sin_addr.s_addr = htonl(INADDR_LOOPBACK);
  CHECK(bind(ls, reinterpret_cast<sockaddr*>(&sa), sizeof sa) == 0);
  socklen_t len = sizeof sa;
  getsockname(ls, reinterpret_cast<sockaddr*>(&sa), &len);
  listen(ls, 4);
  std::atomic<int> requests{0};
  std::thread pc([&] {
    // One connection: answers the first request, then sits on the second (a slow PC) and closes.
    const int fd = accept(ls, nullptr, nullptr);
    char buf[4096];
    for (int i = 0; i < 2; ++i) {
      if (recv(fd, buf, sizeof buf, 0) <= 0) break;
      ++requests;
      if (i == 0) {
        const char ok[] = "HTTP/1.1 200 OK\r\nContent-Length: 2\r\n\r\nok";
        send(fd, ok, sizeof ok - 1, 0);
      }
    }
    std::this_thread::sleep_for(std::chrono::milliseconds(500));
    close(fd);
    // A retry would come on a new connection: count it if it does.
    timeval tv{0, 300000};
    setsockopt(ls, SOL_SOCKET, SO_RCVTIMEO, &tv, sizeof tv);
    const int again = accept(ls, nullptr, nullptr);
    if (again >= 0) {
      if (recv(again, buf, sizeof buf, 0) > 0) ++requests;
      close(again);
    }
  });
  http::Client c("127.0.0.1", ntohs(sa.sin_port), 200);
  CHECK_EQ(c.post("/api/note", "{}").status, 200);
  CHECK_EQ(c.post("/api/note", "{}").status, 0);
  pc.join();
  close(ls);
  CHECK_EQ(requests.load(), 2);
}

TEST("http lets go of a cancelled request at once, and never asks again") {
  const int ls = socket(AF_INET, SOCK_STREAM, 0);
  sockaddr_in sa{};
  sa.sin_family = AF_INET;
  sa.sin_addr.s_addr = htonl(INADDR_LOOPBACK);
  CHECK(bind(ls, reinterpret_cast<sockaddr*>(&sa), sizeof sa) == 0);
  socklen_t len = sizeof sa;
  getsockname(ls, reinterpret_cast<sockaddr*>(&sa), &len);
  listen(ls, 4);  // connects, never answers (a PC stuck on a search)
  auto cancel = std::make_shared<http::Cancel>();
  http::Client c("127.0.0.1", ntohs(sa.sin_port), 10'000);
  c.set_cancel(cancel);
  std::thread later([cancel] {
    std::this_thread::sleep_for(std::chrono::milliseconds(100));
    cancel->cancel();
  });
  const auto from = std::chrono::steady_clock::now();
  CHECK_EQ(c.get_patient("/api/native/v1/search?q=Y").status, 0);
  CHECK(std::chrono::steady_clock::now() - from < std::chrono::seconds(2));
  later.join();
  CHECK_EQ(c.get("/api/ping").error, std::string("cancelled"));
  close(ls);
}
