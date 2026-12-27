#include "data/http.h"
#include <chrono>
#include <thread>

#include <arpa/inet.h>
#include <netdb.h>
#include <netinet/in.h>
#include <netinet/tcp.h>
#include <sys/socket.h>
#include <sys/time.h>
#include <unistd.h>

#include <algorithm>
#include <cctype>
#include <cerrno>
#include <charconv>
#include <cstring>

namespace http {
namespace {

bool iequals_prefix(std::string_view line, std::string_view name) {
  if (line.size() < name.size()) return false;
  for (size_t i = 0; i < name.size(); ++i)
    if (std::tolower(static_cast<unsigned char>(line[i])) != std::tolower(static_cast<unsigned char>(name[i]))) return false;
  return true;
}

std::string_view trim(std::string_view s) {
  while (!s.empty() && (s.front() == ' ' || s.front() == '\t')) s.remove_prefix(1);
  while (!s.empty() && (s.back() == ' ' || s.back() == '\t' || s.back() == '\r')) s.remove_suffix(1);
  return s;
}

}  // namespace

ResponseParser::State ResponseParser::feed(std::string_view bytes) {
  buf_.append(bytes);
  if (mode_ == Mode::Head) {
    const State s = parse_head();
    if (s != State::Done) return s;
  }
  return parse_body();
}

ResponseParser::State ResponseParser::closed() {
  if (mode_ == Mode::UntilClose) {
    res_.body += buf_;
    buf_.clear();
    mode_ = Mode::Done;
    keep_alive_ = false;
    return State::Done;
  }
  return mode_ == Mode::Done ? State::Done : State::Bad;
}

ResponseParser::State ResponseParser::parse_head() {
  const size_t end = buf_.find("\r\n\r\n");
  if (end == std::string::npos) return buf_.size() > 64 * 1024 ? State::Bad : State::More;
  std::string_view head(buf_.data(), end);
  size_t pos = head.find("\r\n");
  const std::string_view status_line = head.substr(0, pos);
  if (status_line.size() < 12 || status_line.substr(0, 5) != "HTTP/") return State::Bad;
  int status = 0;
  const std::string_view code = status_line.substr(9, 3);
  if (std::from_chars(code.data(), code.data() + code.size(), status).ec != std::errc()) return State::Bad;
  res_.status = status;
  keep_alive_ = status_line.substr(5, 3) != "1.0";
  bool chunked = false;
  bool has_length = false;
  size_t length = 0;
  while (pos != std::string_view::npos) {
    const size_t start = pos + 2;
    pos = head.find("\r\n", start);
    const std::string_view line = head.substr(start, pos == std::string_view::npos ? std::string_view::npos : pos - start);
    const size_t colon = line.find(':');
    if (colon == std::string_view::npos) continue;
    const std::string_view name = line.substr(0, colon);
    const std::string_view value = trim(line.substr(colon + 1));
    if (iequals_prefix(name, "content-length") && name.size() == 14) {
      has_length = std::from_chars(value.data(), value.data() + value.size(), length).ec == std::errc();
    } else if (iequals_prefix(name, "transfer-encoding") && name.size() == 17) {
      chunked = value.find("chunked") != std::string_view::npos;
    } else if (iequals_prefix(name, "connection") && name.size() == 10) {
      if (iequals_prefix(value, "close")) keep_alive_ = false;
      if (iequals_prefix(value, "keep-alive")) keep_alive_ = true;
    } else if (iequals_prefix(name, "content-type") && name.size() == 12) {
      res_.content_type = std::string(value);
    }
  }
  buf_.erase(0, end + 4);
  if (chunked) {
    mode_ = Mode::Chunked;
  } else if (has_length) {
    mode_ = Mode::Length;
    want_ = length;
    res_.body.reserve(length);
  } else if (res_.status == 204 || res_.status == 304) {
    mode_ = Mode::Done;
  } else {
    mode_ = Mode::UntilClose;
    keep_alive_ = false;
  }
  return State::Done;
}

ResponseParser::State ResponseParser::parse_body() {
  switch (mode_) {
    case Mode::Head:
      return State::More;
    case Mode::Done:
      return State::Done;
    case Mode::UntilClose:
      res_.body += buf_;
      buf_.clear();
      return State::More;
    case Mode::Length: {
      const size_t take = std::min(want_ - res_.body.size(), buf_.size());
      res_.body.append(buf_, 0, take);
      buf_.erase(0, take);
      if (res_.body.size() == want_) {
        mode_ = Mode::Done;
        return State::Done;
      }
      return State::More;
    }
    case Mode::Chunked:
      for (;;) {
        if (want_ == 0) {
          const size_t eol = buf_.find("\r\n");
          if (eol == std::string::npos) return State::More;
          size_t size = 0;
          const auto r = std::from_chars(buf_.data(), buf_.data() + eol, size, 16);
          if (r.ec != std::errc()) return State::Bad;
          if (size == 0) {
            // The last chunk, then (maybe) trailers, then an empty line.
            const size_t fin = buf_.find("\r\n\r\n", eol);
            if (buf_.compare(eol, 4, "\r\n\r\n") != 0 && fin == std::string::npos) return State::More;
            mode_ = Mode::Done;
            buf_.clear();
            return State::Done;
          }
          buf_.erase(0, eol + 2);
          want_ = size + 2;  // the chunk and its CRLF
        }
        if (buf_.size() < want_) return State::More;
        res_.body.append(buf_, 0, want_ - 2);
        buf_.erase(0, want_);
        want_ = 0;
      }
  }
  return State::Bad;
}

Client::~Client() { close_(); }

void Cancel::cancel() {
  const std::lock_guard lock(mu_);
  cancelled_ = true;
  if (fd_ >= 0) ::shutdown(fd_, SHUT_RDWR);
}

void Cancel::attach(int fd) {
  const std::lock_guard lock(mu_);
  fd_ = fd;
  if (cancelled_) ::shutdown(fd_, SHUT_RDWR);
}

void Cancel::detach() {
  const std::lock_guard lock(mu_);
  fd_ = -1;
}

void Client::close_() {
  if (cancel_) cancel_->detach();  // before the close: the number may be another connection's right after it
  if (fd_ >= 0) ::close(fd_);
  fd_ = -1;
}

bool Client::connect_() {
  addrinfo hints{};
  hints.ai_family = AF_INET;
  hints.ai_socktype = SOCK_STREAM;
  addrinfo* found = nullptr;
  const std::string port = std::to_string(port_);
  if (getaddrinfo(host_.c_str(), port.c_str(), &hints, &found) != 0 || !found) return false;
  const int fd = ::socket(found->ai_family, found->ai_socktype, found->ai_protocol);
  if (fd < 0) {
    freeaddrinfo(found);
    return false;
  }
  timeval tv{};
  tv.tv_sec = timeout_ms_ / 1000;
  tv.tv_usec = (timeout_ms_ % 1000) * 1000;
  setsockopt(fd, SOL_SOCKET, SO_RCVTIMEO, &tv, sizeof tv);
  setsockopt(fd, SOL_SOCKET, SO_SNDTIMEO, &tv, sizeof tv);
  const int one = 1;
  setsockopt(fd, IPPROTO_TCP, TCP_NODELAY, &one, sizeof one);
  const int r = ::connect(fd, found->ai_addr, found->ai_addrlen);
  freeaddrinfo(found);
  if (r != 0) {
    ::close(fd);
    return false;
  }
  fd_ = fd;
  if (cancel_) cancel_->attach(fd);
  return true;
}

Response Client::request(std::string_view method, std::string_view path, std::string_view body, std::string_view type) {
  bool stale = false;
  Response r = once(method, path, body, type, stale);
  // A kept-alive connection the PC closed meanwhile: try once more on a fresh one.
  if (r.status == 0 && stale) r = once(method, path, body, type, stale);
  return r;
}

Response Client::once(std::string_view method, std::string_view path, std::string_view body, std::string_view type, bool& stale) {
  Response fail;
  const bool reused = fd_ >= 0;
  stale = false;
  if (cancel_ && cancel_->cancelled()) {
    fail.error = "cancelled";
    return fail;
  }
  if (fd_ < 0 && !connect_()) {
    fail.error = "couldn't connect to " + host_ + ":" + std::to_string(port_);
    return fail;
  }
  std::string req;
  req.reserve(256 + body.size());
  req.append(method).append(" ").append(path).append(" HTTP/1.1\r\nHost: ").append(host_).append(":").append(std::to_string(port_));
  req.append("\r\nConnection: keep-alive\r\nUser-Agent: MKStream-Native\r\n");
  if (!body.empty() || method == "POST" || method == "PUT") {
    req.append("Content-Type: ").append(type).append("\r\nContent-Length: ").append(std::to_string(body.size())).append("\r\n");
  }
  req.append("\r\n").append(body);
  size_t sent = 0;
  while (sent < req.size()) {
    const ssize_t n = ::send(fd_, req.data() + sent, req.size() - sent, MSG_NOSIGNAL);
    if (n <= 0) {
      close_();
      stale = reused;
      fail.error = "the connection dropped while sending";
      return fail;
    }
    sent += static_cast<size_t>(n);
  }
  ResponseParser parser;
  char buf[32 * 1024];
  bool got_any = false;
  for (;;) {
    const ssize_t n = ::recv(fd_, buf, sizeof buf, 0);
    ResponseParser::State s;
    if (n > 0) {
      got_any = true;
      s = parser.feed(std::string_view(buf, static_cast<size_t>(n)));
    } else if (n == 0) {
      s = parser.closed();
      close_();
      if (s != ResponseParser::State::Done) {
        stale = reused && !got_any;
        fail.error = "the PC closed the connection";
        return fail;
      }
    } else {
      const bool timeout = errno == EAGAIN || errno == EWOULDBLOCK;
      stale = reused && !got_any && errno == ECONNRESET;
      close_();
      fail.error = timeout ? "timed out" : "the connection dropped";
      return fail;
    }
    if (s == ResponseParser::State::Bad) {
      close_();
      fail.error = "the answer wasn't HTTP";
      return fail;
    }
    if (s == ResponseParser::State::Done) {
      if (!parser.keep_alive()) close_();
      return parser.take();
    }
  }
}

std::string encode(std::string_view s) {
  static constexpr char kHex[] = "0123456789ABCDEF";
  std::string out;
  for (const char ch : s) {
    const auto c = static_cast<unsigned char>(ch);
    if (std::isalnum(c) || c == '-' || c == '_' || c == '.' || c == '~') {
      out += ch;
    } else {
      out += '%';
      out += kHex[c >> 4];
      out += kHex[c & 15];
    }
  }
  return out;
}

}  // namespace http

namespace http {

Response Client::get_patient(std::string_view path, int tries, int wait_ms) {
  Response r;
  for (int i = 0; i < tries; ++i) {
    if (i > 0) std::this_thread::sleep_for(std::chrono::milliseconds(wait_ms));
    r = get(path);
    if ((cancel_ && cancel_->cancelled()) || r.ok() || (r.status >= 400 && r.status < 500)) break;
  }
  return r;
}

}  // namespace http
