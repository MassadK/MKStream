// A very small test runner: TEST(name) { CHECK(expr); CHECK_EQ(a, b); }
#pragma once

#include <cmath>
#include <cstdio>
#include <functional>
#include <sstream>
#include <string>
#include <vector>

namespace check {
struct Case {
  const char* name;
  std::function<void()> run;
};
std::vector<Case>& cases();
extern int failures;
struct Add {
  Add(const char* name, std::function<void()> fn) { cases().push_back({name, std::move(fn)}); }
};
template <typename A, typename B>
void eq(const A& a, const B& b, const char* ea, const char* eb, const char* file, int line) {
  if (!(a == b)) {
    std::ostringstream s;
    s << a << " != " << b;
    std::printf("  FAIL %s:%d: %s == %s (%s)\n", file, line, ea, eb, s.str().c_str());
    ++failures;
  }
}
}  // namespace check

#define MKS_CAT2(a, b) a##b
#define MKS_CAT(a, b) MKS_CAT2(a, b)
#define TEST(name)                                                         \
  static void MKS_CAT(test_, __LINE__)();                                  \
  static check::Add MKS_CAT(add_, __LINE__)(name, MKS_CAT(test_, __LINE__)); \
  static void MKS_CAT(test_, __LINE__)()
#define CHECK(e)                                                   \
  do {                                                             \
    if (!(e)) {                                                    \
      std::printf("  FAIL %s:%d: %s\n", __FILE__, __LINE__, #e);   \
      ++check::failures;                                           \
    }                                                              \
  } while (0)
#define CHECK_EQ(a, b) check::eq((a), (b), #a, #b, __FILE__, __LINE__)
#define CHECK_NEAR(a, b, eps) CHECK(std::fabs(static_cast<double>(a) - static_cast<double>(b)) <= (eps))
