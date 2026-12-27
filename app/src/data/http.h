// A small HTTP/1.1 client for the home network: one kept-alive connection per client (use one client per thread).
// No TLS, no redirects: the TV only ever talks to the PC.
#pragma once

#include <atomic>
#include <cstdint>
#include <memory>
#include <mutex>
#include <string>
#include <string_view>

namespace http {

struct Response {
  int status = 0;            // 0 when nothing came back (see error)
  std::string content_type;
  std::string body;
  std::string error;         // plain words: "couldn't connect", "timed out", …
  bool ok() const { return status >= 200 && status < 300; }
};

// Reads a response from bytes as they arrive: status line, headers, then a body by Content-Length, chunked, or
// until the connection closes.
class ResponseParser {
 public:
  enum class State { More, Done, Bad };
  State feed(std::string_view bytes);
  // The connection closed: a body "until close" is complete; anything else unfinished is bad.
  State closed();
  Response take() { return std::move(res_); }
  bool keep_alive() const { return keep_alive_; }

 private:
  State parse_head();
  State parse_body();
  enum class Mode { Head, Length, Chunked, UntilClose, Done } mode_ = Mode::Head;
  std::string buf_;
  size_t want_ = 0;
  Response res_;
  bool keep_alive_ = true;
};

// Lets go of a request from another thread: the connection is cut, so the thread waiting on it is free at once and the
// PC can stop working on an answer nobody wants.
class Cancel {
 public:
  void cancel();
  bool cancelled() const { return cancelled_; }

 private:
  friend class Client;
  void attach(int fd);
  void detach();
  std::mutex mu_;
  int fd_ = -1;
  std::atomic<bool> cancelled_{false};
};

class Client {
 public:
  Client(std::string host, uint16_t port, int timeout_ms = 8000) : host_(std::move(host)), port_(port), timeout_ms_(timeout_ms) {}
  ~Client();
  Client(const Client&) = delete;
  Client& operator=(const Client&) = delete;
  // Set before the first request; one Cancel per client.
  void set_cancel(std::shared_ptr<Cancel> cancel) { cancel_ = std::move(cancel); }

  Response get(std::string_view path) { return request("GET", path, {}, {}); }
  // A GET that asks again (after wait_ms) when the PC failed rather than refused: nothing came back or a 5xx (a PC
  // that just started answers its first big lists late or with 502, then quickly). For reads only, on a worker.
  Response get_patient(std::string_view path, int tries = 3, int wait_ms = 4000);
  Response post(std::string_view path, std::string_view body, std::string_view type = "application/json") {
    return request("POST", path, body, type);
  }
  // Any method (PUT, DELETE, ...) with a JSON body.
  Response request_raw(std::string_view method, std::string_view path, std::string_view body) {
    return request(method, path, body, body.empty() ? std::string_view() : std::string_view("application/json"));
  }
  const std::string& host() const { return host_; }
  uint16_t port() const { return port_; }

 private:
  Response request(std::string_view method, std::string_view path, std::string_view body, std::string_view type);
  // stale: the failure was a kept-alive connection the PC had already closed (nothing came back), so the request can
  // safely go again on a fresh one. A timeout is not: the PC may still be working on it.
  Response once(std::string_view method, std::string_view path, std::string_view body, std::string_view type, bool& stale);
  bool connect_();
  void close_();
  std::string host_;
  uint16_t port_;
  int timeout_ms_;
  int fd_ = -1;
  std::shared_ptr<Cancel> cancel_;
};

// "a%20b" for a query parameter.
std::string encode(std::string_view s);

}  // namespace http
