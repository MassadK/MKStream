// Calls to the TV's own services (LG's "luna" bus) through the TV's libhelpers. On a desktop build nothing answers.
#pragma once

#include <functional>
#include <string>

#ifdef MKS_WEBOS
#include <libhelpers.h>
#endif

namespace platform::luna {

#ifdef MKS_WEBOS
// The raw calls, for the video player's long-lived subscriptions. `ctx` must stay alive until its answer came.
int call(const char* uri, const char* payload, HContext* ctx);
void unregister(HContext* ctx);
const char* reply_text(LSMessage* reply);
#endif
// Why nothing can be called ("" when all is well).
const std::string& error();

// One call and its one answer (JSON text), handed to `done` from pump() on the main thread. No answer within
// timeout_ms, or a call that couldn't be made: `done` gets "".
void request(const std::string& uri, const std::string& payload, std::function<void(const std::string&)> done, int timeout_ms = 4000);

// Once a frame, on the main thread: hands the TV's answers over, never waiting.
void pump();

}  // namespace platform::luna
