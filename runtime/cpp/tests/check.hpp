#pragma once

#include <cmath>
#include <cstdio>
#include <functional>
#include <string>
#include <vector>

namespace check {

struct Case {
  const char* name;
  std::function<void()> fn;
};

inline std::vector<Case>& registry() {
  static std::vector<Case> cases;
  return cases;
}

inline int& failures() {
  static int n = 0;
  return n;
}

struct Register {
  Register(const char* name, std::function<void()> fn) { registry().push_back({name, std::move(fn)}); }
};

inline void fail(const char* file, int line, const std::string& what) {
  std::printf("  %s:%d: %s\n", file, line, what.c_str());
  failures()++;
}

}  // namespace check

#define ACE_CAT2(a, b) a##b
#define ACE_CAT(a, b) ACE_CAT2(a, b)
#define TEST(name)                                                             \
  static void ACE_CAT(test_, __LINE__)();                                      \
  static check::Register ACE_CAT(reg_, __LINE__)(name, ACE_CAT(test_, __LINE__)); \
  static void ACE_CAT(test_, __LINE__)()

#define CHECK(cond) \
  do { if (!(cond)) check::fail(__FILE__, __LINE__, #cond); } while (0)

#define CHECK_NEAR(a, b, eps)                                                                        \
  do {                                                                                               \
    double va = (a), vb = (b);                                                                       \
    if (!(std::fabs(va - vb) <= (eps)))                                                              \
      check::fail(__FILE__, __LINE__, std::string(#a " = ") + std::to_string(va) + ", expected " +   \
                                          std::to_string(vb));                                       \
  } while (0)
