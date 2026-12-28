#include "platform/helper.h"

#include <fcntl.h>
#include <signal.h>
#include <sys/prctl.h>
#include <sys/wait.h>
#include <unistd.h>

#include <cstdlib>
#include <cstring>
#include <vector>

#include "app/log.h"

namespace platform {
namespace {
constexpr auto kAgain = std::chrono::seconds(2);
constexpr const char* kLog = "/tmp/mkstream-server.log";
// The TV closes an app that uses too much memory, and this counts with it. V8 also needs it said: its own guess can be too low.
constexpr const char* kHeap = "--max-old-space-size=96";

// The app's surroundings, but for the libraries: Node brings its own.
std::vector<std::string> surroundings(const std::string& dir) {
  std::vector<std::string> out;
  for (char** e = environ; *e; ++e)
    if (std::strncmp(*e, "LD_", 3) != 0) out.emplace_back(*e);
  out.push_back("LD_LIBRARY_PATH=" + dir + "node/lib");
  out.push_back("ON_TV=1");
  out.push_back("PORT=" + std::to_string(Helper::kPort));
  out.push_back("DATA_DIR=" + dir + "data");
  return out;
}

std::vector<char*> pointers(std::vector<std::string>& all) {
  std::vector<char*> out;
  for (auto& s : all) out.push_back(s.data());
  out.push_back(nullptr);
  return out;
}
}  // namespace

void Helper::start(const std::string& app_dir) {
  if (access((app_dir + "node/node").c_str(), X_OK) != 0) return;
  dir_ = app_dir;
  launch();
}

void Helper::launch() {
  std::vector<std::string> args{"node", kHeap, dir_ + "server/server.js"}, env = surroundings(dir_);
  const std::vector<char*> argv = pointers(args), envp = pointers(env);
  const std::string home = dir_ + "node", program = home + "/node";
  const pid_t app = getpid();
  const pid_t pid = fork();
  if (pid < 0) return logx::error("the helper couldn't be started");
  if (pid == 0) {
    // Only calls that are safe after a fork.
    prctl(PR_SET_PDEATHSIG, SIGTERM);
    if (getppid() != app) _exit(1);
    if (nice(5) == -1) {}  // the picture on the screen goes first
    const int in = open("/dev/null", O_RDONLY), log = open(kLog, O_WRONLY | O_CREAT | O_TRUNC, 0600);
    dup2(in, 0);
    dup2(log, 1);
    dup2(log, 2);
    for (int fd = 3; fd < 256; ++fd) close(fd);
    // Its loader is named by a path that starts in this folder (tools/get_node.sh).
    if (chdir(home.c_str()) == 0) execve(program.c_str(), argv.data(), envp.data());
    _exit(127);
  }
  pid_ = pid;
  again_at_ = std::chrono::steady_clock::now() + kAgain;
  logx::info("the helper is started");
}

void Helper::watch() {
  if (!there()) return;
  int status = 0;
  if (pid_ > 0 && waitpid(pid_, &status, WNOHANG) == pid_) {
    pid_ = -1;
    logx::error("the helper ended, " + (WIFEXITED(status) ? "code " + std::to_string(WEXITSTATUS(status)) : "signal " + std::to_string(WTERMSIG(status))));
  }
  if (pid_ < 0 && std::chrono::steady_clock::now() >= again_at_) launch();
}

Helper::~Helper() {
  if (pid_ <= 0) return;
  kill(pid_, SIGTERM);
  waitpid(pid_, nullptr, 0);
}

}  // namespace platform
