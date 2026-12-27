// LG's two service menus. The app only opens them; it never changes anything in there.
#pragma once

#include <functional>
#include <string>

namespace platform {

enum class ServiceMenu { InStart, EzAdjust };

// The TV's own name for each: "inStart", "ezAdjust".
const char* service_menu_key(ServiceMenu m);

// Asks the TV to open one. `done(why)` comes on the main thread: "" when the TV said yes, else what it said.
void open_service_menu(ServiceMenu m, std::function<void(const std::string& why)> done);

// What an answer from the TV means ("" = it said yes).
std::string launch_problem(const std::string& answer);

}  // namespace platform
