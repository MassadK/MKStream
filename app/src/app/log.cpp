#include "app/log.h"

#include <chrono>
#include <csignal>
#include <execinfo.h>
#include <sys/resource.h>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <mutex>
#include <unistd.h>

#include "data/json.h"

namespace logx {
namespace {
std::mutex g_mutex;
std::vector<std::string> g_lines;

// Every line also goes to a file, so a start that fails before the PC is reached can still be read on the TV
// (update.cmd prints it). MKS_LOG moves it.
FILE* g_file = nullptr;
int g_fd = -1;

FILE* file() {
  static bool tried = false;
  if (!tried) {
    tried = true;
    const char* path = std::getenv("MKS_LOG");
    g_file = std::fopen(path ? path : "/tmp/mkstream.log", "w");
    if (g_file) g_fd = fileno(g_file);
  }
  return g_file;
}

void on_crash(int sig) {
  // Only async-signal-safe calls here.
  char msg[64] = "[error] crashed: signal ";
  const size_t n = std::strlen(msg);
  msg[n] = static_cast<char>('0' + (sig / 10) % 10);
  msg[n + 1] = static_cast<char>('0' + sig % 10);
  msg[n + 2] = '\n';
  if (g_fd >= 0) (void)!write(g_fd, msg, n + 3);
  (void)!write(2, msg, n + 3);
  // Where it happened: return addresses, read on the PC against the build's unstripped binary (CI keeps it).
  void* frames[32];
  const int count = backtrace(frames, 32);
  if (g_fd >= 0) backtrace_symbols_fd(frames, count, g_fd);
  std::signal(sig, SIG_DFL);
  std::raise(sig);
}

// Seconds since the app began, so that waits can be read from the log.
std::string stamped(const std::string& text) {
  static const auto began = std::chrono::steady_clock::now();
  char at[32];
  std::snprintf(at, sizeof at, "%.2f ", std::chrono::duration<double>(std::chrono::steady_clock::now() - began).count());
  return at + text;
}

void push(const char* level, const std::string& said) {
  const std::string text = stamped(said);
  std::fprintf(stderr, "[%s] %s\n", level, text.c_str());
  std::lock_guard lock(g_mutex);
  if (FILE* f = file()) {
    std::fprintf(f, "[%s] %s\n", level, text.c_str());
    std::fflush(f);
  }
  if (g_lines.size() < 2000) g_lines.push_back("{\"kind\":\"log\",\"level\":\"" + std::string(level) + "\",\"text\":" + json::quote(text) + "}");
}
}  // namespace

void install_crash_log() {
  // No core dump on a crash: the TV wrote a 174 MB one into the app folder per crash, and they would pile
  // up. The log's crash line and backtrace say where it happened.
  const rlimit none{0, 0};
  setrlimit(RLIMIT_CORE, &none);
  {
    std::lock_guard lock(g_mutex);
    file();
  }
  // backtrace() loads its unwinder on first use: once now, not inside the crash.
  void* warm[2];
  (void)backtrace(warm, 2);
  char at[96];
  std::snprintf(at, sizeof at, "crash log ready (install_crash_log at %p)", reinterpret_cast<void*>(&install_crash_log));
  push("info", at);
  for (int sig : {SIGSEGV, SIGABRT, SIGBUS, SIGILL, SIGFPE}) std::signal(sig, on_crash);
}

void info(const std::string& text) { push("info", text); }
void error(const std::string& text) { push("error", text); }
void json_line(std::string line) {
  std::lock_guard lock(g_mutex);
  if (g_lines.size() < 2000) g_lines.push_back(std::move(line));
}
std::vector<std::string> drain() {
  std::lock_guard lock(g_mutex);
  std::vector<std::string> out;
  out.swap(g_lines);
  return out;
}

}  // namespace logx
