#include "platform/luna.h"

#include <chrono>
#include <list>
#include <memory>
#include <mutex>
#include <vector>

#include "app/log.h"

#ifdef MKS_WEBOS
#include <dlfcn.h>
#endif

namespace platform::luna {
namespace {

using Clock = std::chrono::steady_clock;

struct Request {
#ifdef MKS_WEBOS
  HContext ctx{};  // first: the helper hands it back to the callback
#endif
  std::function<void(const std::string&)> done;
  Clock::time_point until;
  bool answered = false;
  std::string answer;
};

std::mutex g_mutex;
// Never freed: the helper may still hold a context after its answer (a few dozen bytes per call).
std::list<Request>& requests() {
  static auto* all = new std::list<Request>;
  return *all;
}

#ifdef MKS_WEBOS
// The toolchain's libhelpers is an empty stand-in, so the app doesn't link it: it opens the TV's own copy.
struct Helpers {
  int (*call)(const char*, const char*, HContext*) = nullptr;
  int (*unregister)(HContext*) = nullptr;
  const char* (*message)(LSMessage*) = nullptr;
  int (*iterate)(void*, int) = nullptr;  // g_main_context_iteration: answers arrive through glib's main loop
  std::string error;
};

const Helpers& helpers() {
  static const Helpers h = [] {
    Helpers x;
    void* lib = dlopen("libhelpers.so.2", RTLD_NOW | RTLD_GLOBAL);
    if (!lib) lib = dlopen("/usr/lib/libhelpers.so.2", RTLD_NOW | RTLD_GLOBAL);
    if (!lib) {
      const char* e = dlerror();
      x.error = std::string("The TV has no libhelpers: ") + (e ? e : "");
      logx::error(x.error);
      return x;
    }
    x.call = reinterpret_cast<int (*)(const char*, const char*, HContext*)>(dlsym(lib, "HLunaServiceCall"));
    x.unregister = reinterpret_cast<int (*)(HContext*)>(dlsym(lib, "HUnregisterServiceCallback"));
    x.message = reinterpret_cast<const char* (*)(LSMessage*)>(dlsym(lib, "HLunaServiceMessage"));
    if (void* glib = dlopen("libglib-2.0.so.0", RTLD_NOW | RTLD_GLOBAL))
      x.iterate = reinterpret_cast<int (*)(void*, int)>(dlsym(glib, "g_main_context_iteration"));
    if (!x.call || !x.message) x.error = "The TV's libhelpers has no HLunaServiceCall";
    logx::info("luna helpers: " + (x.error.empty() ? std::string("ready") : x.error) + (x.iterate ? "" : ", no glib loop"));
    return x;
  }();
  return h;
}

bool on_reply(LSHandle*, LSMessage* reply, void* data) {
  auto* r = static_cast<Request*>(data);
  const char* text = reply_text(reply);
  std::lock_guard lock(g_mutex);
  if (r && !r->answered) {
    r->answered = true;
    r->answer = text ? text : "";
  }
  return true;
}
#endif

}  // namespace

#ifdef MKS_WEBOS
int call(const char* uri, const char* payload, HContext* ctx) {
  const auto& h = helpers();
  if (!h.call) return -1;
  ctx->userdata = ctx;  // the context is first in its owner, so either pointer the helper hands back is the owner
  const int r = h.call(uri, payload, ctx);
  if (r != 0) logx::error("luna call failed (" + std::to_string(r) + "): " + uri);
  return r;
}

void unregister(HContext* ctx) {
  if (helpers().unregister) helpers().unregister(ctx);
}

const char* reply_text(LSMessage* reply) { return helpers().message ? helpers().message(reply) : nullptr; }

const std::string& error() { return helpers().error; }
#else
const std::string& error() {
  static const std::string e = "This isn't a TV";
  return e;
}
#endif

void request(const std::string& uri, const std::string& payload, std::function<void(const std::string&)> done, int timeout_ms) {
  Request* r = nullptr;
  {
    std::lock_guard lock(g_mutex);
    r = &requests().emplace_back();
    r->done = std::move(done);
    r->until = Clock::now() + std::chrono::milliseconds(timeout_ms);
  }
#ifdef MKS_WEBOS
  r->ctx.callback = on_reply;
  r->ctx.pub = 1;
  const bool sent = call(uri.c_str(), payload.c_str(), &r->ctx) == 0;
#else
  (void)payload;
  logx::info("luna (only on the TV): " + uri);
  const bool sent = false;
#endif
  if (!sent) {
    std::lock_guard lock(g_mutex);
    r->answered = true;
  }
}

void pump() {
#ifdef MKS_WEBOS
  if (const auto it = helpers().iterate)
    for (int i = 0; i < 8 && it(nullptr, 0); ++i) {
    }
#endif
  // Collected first and called outside the lock: an answer may make another call.
  std::vector<std::pair<std::function<void(const std::string&)>, std::string>> ready;
  {
    std::lock_guard lock(g_mutex);
    const auto now = Clock::now();
    for (auto& r : requests()) {
      if (!r.done || (!r.answered && now < r.until)) continue;
      r.answered = true;  // a later answer is dropped
      ready.emplace_back(std::move(r.done), r.answer);
      r.done = nullptr;
    }
  }
  for (auto& [done, answer] : ready) done(answer);
}

}  // namespace platform::luna
