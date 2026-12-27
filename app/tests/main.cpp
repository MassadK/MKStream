#include "check.h"

namespace check {
std::vector<Case>& cases() {
  static std::vector<Case> all;
  return all;
}
int failures = 0;
}  // namespace check

int main() {
  for (const auto& c : check::cases()) {
    const int before = check::failures;
    c.run();
    std::printf("%s %s\n", check::failures == before ? "ok  " : "FAIL", c.name);
  }
  std::printf("%zu tests, %d failed checks\n", check::cases().size(), check::failures);
  return check::failures ? 1 : 0;
}
