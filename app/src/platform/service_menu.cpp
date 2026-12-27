#include "platform/service_menu.h"

#include "app/log.h"
#include "data/json.h"
#include "platform/luna.h"

namespace platform {

const char* service_menu_key(ServiceMenu m) { return m == ServiceMenu::InStart ? "inStart" : "ezAdjust"; }

std::string launch_problem(const std::string& answer) {
  if (answer.empty()) return "no answer";
  const auto doc = json::Doc::parse(answer);
  if (doc.root()["returnValue"].boolean(false)) return "";
  return doc.root()["errorText"].str(answer.substr(0, 160));
}

void open_service_menu(ServiceMenu m, std::function<void(const std::string&)> done) {
  const std::string payload =
      std::string(R"({"id":"com.webos.app.factorywin","params":{"id":"executeFactory","irKey":")") + service_menu_key(m) + "\"}}";
  luna::request("luna://com.webos.applicationManager/launch", payload, [m, done = std::move(done)](const std::string& answer) {
    logx::info(std::string("service menu ") + service_menu_key(m) + ", the TV's answer: " + (answer.empty() ? "none" : answer.substr(0, 300)));
    done(launch_problem(answer));
  });
}

}  // namespace platform
