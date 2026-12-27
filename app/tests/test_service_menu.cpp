#include "check.h"
#include "platform/service_menu.h"

TEST("the TV's answer to opening a service menu is understood") {
  using platform::launch_problem;
  CHECK_EQ(launch_problem(R"({"returnValue":true,"processId":""})"), std::string());
  CHECK_EQ(launch_problem(R"({"returnValue":false,"errorCode":-1,"errorText":"Denied method call"})"), std::string("Denied method call"));
  CHECK_EQ(launch_problem(""), std::string("no answer"));
}
