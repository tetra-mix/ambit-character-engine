// Prints the trace of the one-minute scenario. test/parity/compare.mjs runs the native build and the Wasm build of this
// file and compares what they print.
#include <cstdio>
#include <cstdlib>

#include "scenario.hpp"

namespace {

void line(char kind, const std::vector<int>& values) {
  if (values.empty()) return;
  std::putchar(kind);
  for (int v : values) std::printf(" %d", v);
  std::putchar('\n');
}

}

int main(int argc, char** argv) {
  if (argc != 3) {
    std::fprintf(stderr, "usage: parity_trace <repository> <seed>\n");
    return 2;
  }
  const scenario::Files files(argv[1]);
  std::vector<int> released;
  ace::Session session(std::strtoull(argv[2], nullptr, 10), [&](int handle) { released.push_back(handle); });
  for (const scenario::Frame& f : scenario::run(session, released, files)) {
    std::putchar('v');
    for (float v : f.values) std::printf(" %.9g", double(v));
    std::putchar('\n');
    line('a', f.assets);
    line('e', f.events);
    line('r', f.released);
  }
  return 0;
}
