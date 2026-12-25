#include "ambit_renderer.h"

#include <cstdlib>
#include <cstring>
#include <limits>

#include "check.hpp"

namespace {

const std::string kCatalog = ACE_REPO_ROOT "/3Dmodels/catalog.json";

anr_str str(const char* s) { return {s, std::strlen(s)}; }

std::string lastError() {
  size_t size = 0;
  anr_get_error(nullptr, 0, &size);
  std::string s(size, 0);
  anr_get_error(s.data(), size, &size);
  s.pop_back();
  return s;
}

#define OK(call)                                                                                  \
  do {                                                                                            \
    if (int32_t status = (call)) check::fail(__FILE__, __LINE__, #call " gave " + std::to_string(status) + ": " + lastError()); \
  } while (0)

struct Picture {
  int w, h;
  std::vector<uint8_t> rgba;
  const uint8_t* at(int x, int y) const { return &rgba[size_t(y * w + x) * 4]; }
  /** Pixels that are not empty, in a rectangle. */
  int covered(int x0, int y0, int x1, int y1) const {
    int n = 0;
    for (int y = y0; y < y1; y++) {
      for (int x = x0; x < x1; x++) n += at(x, y)[3] > 0;
    }
    return n;
  }
  int covered() const { return covered(0, 0, w, h); }
  bool operator==(const Picture&) const = default;
};

int different(const Picture& a, const Picture& b) {
  int n = 0;
  for (size_t i = 0; i < a.rgba.size(); i += 4) {
    int d = 0;
    for (size_t c = 0; c < 4; c++) d += std::abs(a.rgba[i + c] - b.rgba[i + c]);
    n += d > 24;
  }
  return n;
}

struct Stage {
  anr_surface* surface = nullptr;
  anr_ctx* ctx = nullptr;
  int w, h;

  Stage(int w, int h) : w(w), h(h) {
    OK(anr_surface_offscreen(w, h, &surface));
    OK(anr_create(surface, str(kCatalog.c_str()), &ctx));
  }
  ~Stage() {
    anr_destroy(&ctx);
    OK(anr_surface_destroy(&surface));
    CHECK(ctx == nullptr && surface == nullptr);
  }

  int32_t apply(uint64_t actor, uint32_t kind, const char* key, const char* slot = "") {
    return anr_apply(ctx, actor, 1, kind, str(key), str(slot));
  }
  Picture picture(const std::vector<anr_placement>& placements, double dt = 0.0) {
    Picture p{w, h, std::vector<uint8_t>(size_t(w * h) * 4)};
    OK(anr_frame(ctx, placements.data(), placements.size(), dt));
    OK(anr_surface_read(surface, p.rgba.data(), p.rgba.size()));
    return p;
  }
};

anr_placement at(uint64_t actor, int x, int y, int size, uint64_t generation = 1) { return {actor, generation, x, y, size, size}; }

}

TEST("renderer: the character stands upright on a transparent background") {
  Stage s(256, 256);
  OK(anr_load(s.ctx, 1, 1, str("soft-boy")));
  const Picture p = s.picture({at(1, 0, 0, 256)});
  CHECK(p.at(0, 0)[3] == 0 && p.at(255, 0)[3] == 0 && p.at(0, 255)[3] == 0);
  CHECK(p.covered() > 256 * 256 / 5 && p.covered() < 256 * 256 * 4 / 5);
  // Black hair above, and a face below it.
  const uint8_t* hair = nullptr;
  for (int y = 0; y < 256 && !hair; y++) {
    if (p.at(128, y)[3] == 255 && p.at(128, y + 8)[3] == 255) hair = p.at(128, y + 8);
  }
  const uint8_t* face = p.at(128, 165);
  CHECK(hair && hair[0] + hair[1] + hair[2] < 240);
  CHECK(face[3] == 255 && face[0] > 170 && face[0] > face[2]);
  // Premultiplied: no color is above the alpha, and the edge is smooth.
  int above = 0, partial = 0;
  for (size_t i = 0; i < p.rgba.size(); i += 4) {
    above += std::max({p.rgba[i], p.rgba[i + 1], p.rgba[i + 2]}) > p.rgba[i + 3] + 1;
    partial += p.rgba[i + 3] > 0 && p.rgba[i + 3] < 255;
  }
  CHECK(above == 0 && partial > 100);
}

TEST("renderer: two characters stay in their rectangles, counted from the top left") {
  Stage s(400, 200);
  OK(anr_load(s.ctx, 1, 1, str("soft-boy")));
  OK(anr_load(s.ctx, 2, 1, str("test-round")));
  const Picture both = s.picture({at(1, 0, 0, 100), at(2, 200, 100, 100)});
  CHECK(both.covered(0, 0, 100, 100) > 1000 && both.covered(200, 100, 300, 200) > 1000);
  CHECK(both.covered() == both.covered(0, 0, 100, 100) + both.covered(200, 100, 300, 200));
  CHECK(s.picture({at(2, 200, 100, 100)}).covered(0, 0, 200, 200) == 0);
  CHECK(s.picture({}).covered() == 0);
}

TEST("renderer: the later placement is in front, without a mix of the two") {
  Stage s(200, 200);
  OK(anr_load(s.ctx, 1, 1, str("soft-boy")));
  OK(anr_load(s.ctx, 2, 1, str("test-round")));
  const anr_placement boy = at(1, 0, 0, 200), round = at(2, 0, 0, 200);
  const Picture alone[2] = {s.picture({boy}), s.picture({round})};
  const Picture stacked[2] = {s.picture({round, boy}), s.picture({boy, round})};
  for (int front : {0, 1}) {
    int wrong = 0, seen = 0;
    for (int y = 0; y < 200; y++) {
      for (int x = 0; x < 200; x++) {
        if (alone[front].at(x, y)[3] != 255) continue;
        seen++;
        for (int c = 0; c < 4; c++) wrong += std::abs(alone[front].at(x, y)[c] - stacked[front].at(x, y)[c]) > 2;
      }
    }
    CHECK(seen > 4000 && wrong == 0);
  }
}

TEST("renderer: the eyes close, so the morph targets reach the GPU") {
  Stage s(300, 300);
  OK(anr_load(s.ctx, 1, 1, str("soft-boy")));
  OK(s.apply(1, ANR_REDUCED_MOTION, "on"));
  const Picture open = s.picture({at(1, 0, 0, 300)});
  OK(s.apply(1, ANR_PLAY, "EyesClosed"));
  int most = 0;
  for (int i = 0; i < 20; i++) most = std::max(most, different(open, s.picture({at(1, 0, 0, 300)}, 0.05)));
  CHECK(most > 300);
}

TEST("renderer: glasses go on, stay on the face and come off again") {
  Stage s(300, 300);
  OK(anr_load(s.ctx, 1, 1, str("soft-boy")));
  const Picture bare = s.picture({at(1, 0, 0, 300)});
  OK(s.apply(1, ANR_EQUIP, "glasses"));
  const Picture worn = s.picture({at(1, 0, 0, 300)});
  CHECK(different(bare, worn) > 300 && different(bare, worn) < 9000);
  OK(s.apply(1, ANR_REMOVE, "", "eyewear"));
  CHECK(different(bare, s.picture({at(1, 0, 0, 300)})) == 0);
  OK(s.apply(1, ANR_REMOVE, "", "eyewear"));
}

TEST("renderer: a character is dressed from a preset, and a bad one changes nothing") {
  Stage s(600, 300);
  auto dress = [&](uint64_t actor, const std::string& more) {
    const std::string preset = R"({"version": 2, "characterId": "human-v1", "accessories": {)" + more + "}";
    return anr_dress(s.ctx, actor, 1, str(preset.c_str()));
  };
  OK(anr_load(s.ctx, 1, 1, str("human-v1")));
  OK(anr_load(s.ctx, 2, 1, str("human-v1")));
  const std::vector<anr_placement> both{at(1, 0, 0, 300), at(2, 300, 0, 300)};
  const Picture plain = s.picture(both);
  CHECK(plain.covered(0, 0, 300, 300) > 10000 && plain.covered(0, 0, 300, 300) == plain.covered(300, 0, 600, 300));
  OK(dress(1, R"(}, "parts": {"hair": "hair-twin-tails"}, "materials": {"hair": {"color": "#ff0000"}}, "morphs": {"faceWidth": 1})"));
  const Picture dressed = s.picture(both);
  int left = 0, right = 0, red = 0;
  for (int y = 0; y < 300; y++) {
    for (int x = 0; x < 600; x++) {
      (x < 300 ? left : right) += std::memcmp(plain.at(x, y), dressed.at(x, y), 4) != 0;
      const uint8_t* p = dressed.at(x, y);
      red += p[0] > 100 && p[1] < 30 && p[2] < 30;
    }
  }
  CHECK(left > 5000 && right == 0 && red > 2000);
  CHECK(dress(1, R"(}, "parts": {"hair": "hair-none"})") == ANR_INVALID && lastError().find("hair-none") != std::string::npos);
  CHECK(s.picture(both) == dressed);
  OK(dress(1, R"("headwear": {"asset": "hat"}})"));
  CHECK(different(dressed, s.picture(both)) > 1000);
  OK(dress(1, "}"));
  CHECK(different(plain, s.picture(both)) == 0);
  OK(anr_load(s.ctx, 1, 2, str("soft-boy")));
  CHECK(dress(1, "}") == ANR_STALE && anr_dress(s.ctx, 1, 2, str("{}")) == ANR_INVALID && anr_dress(s.ctx, 2, 1, str("")) == ANR_INVALID);
}

TEST("renderer: two characters turn towards each other and back to the front") {
  Stage s(400, 200);
  OK(anr_load(s.ctx, 1, 1, str("soft-boy")));
  OK(anr_load(s.ctx, 2, 1, str("soft-boy")));
  OK(s.apply(1, ANR_REDUCED_MOTION, "on"));
  OK(s.apply(2, ANR_REDUCED_MOTION, "on"));
  const std::vector<anr_placement> both{at(1, 0, 0, 200), at(2, 200, 0, 200)};
  const Picture front = s.picture(both);
  OK(anr_face(s.ctx, 1, 1, 32, 0));
  OK(anr_face(s.ctx, 2, 1, -32, 0));
  const Picture turned = s.picture(both);
  // The skin moves to the side they turn to, and the hair at the back of the head comes out on the other.
  auto face = [](const Picture& p, int x0) {
    double sum = 0, n = 0;
    for (int y = 0; y < 200; y++) {
      for (int x = x0; x < x0 + 200; x++) {
        const uint8_t* c = p.at(x, y);
        if (c[3] == 255 && c[0] > 180) sum += x - x0, n++;
      }
    }
    return n > 0 ? sum / n : 0;
  };
  CHECK(face(turned, 0) > face(front, 0) + 5);
  CHECK(face(turned, 200) > 0 && face(turned, 200) < face(front, 200) - 5);
  OK(anr_face(s.ctx, 1, 1, 0, 0));
  OK(anr_face(s.ctx, 2, 1, 0, 0));
  CHECK(different(front, s.picture(both)) == 0);
}

TEST("renderer: a resize takes effect with the next frame") {
  Stage s(100, 100);
  OK(anr_load(s.ctx, 1, 1, str("test-wide")));
  const Picture small = s.picture({at(1, 0, 0, 100)});
  OK(anr_surface_resize(s.surface, 200, 150));
  s.w = 200;
  s.h = 150;
  CHECK(s.picture({at(1, 0, 0, 100)}).covered(0, 0, 100, 100) == small.covered());
}

TEST("renderer: every refusal has its status and a reason") {
  Stage s(64, 64);
  anr_ctx* second = nullptr;
  anr_surface* other = nullptr;
  OK(anr_surface_offscreen(8, 8, &other));
  CHECK(anr_create(other, str(kCatalog.c_str()), &second) == ANR_UNSUPPORTED && !second);
  OK(anr_surface_destroy(&other));
  CHECK(anr_surface_offscreen(0, 8, &other) == ANR_INVALID && !other);
  CHECK(anr_surface_destroy(&s.surface) == ANR_INVALID && s.surface);

  CHECK(anr_load(s.ctx, 1, 1, str("nobody")) == ANR_INVALID && lastError().find("nobody") != std::string::npos);
  OK(anr_load(s.ctx, 1, 1, str("test-round")));
  CHECK(anr_load(s.ctx, 1, 1, str("soft-boy")) == ANR_STALE);
  CHECK(s.apply(2, ANR_PLAY, "Wave") == ANR_STALE);
  CHECK(s.apply(1, ANR_PLAY, "Dance") == ANR_INVALID && s.apply(1, 9, "") == ANR_INVALID);
  CHECK(s.apply(1, ANR_ACTIVITY, "Bored") == ANR_INVALID && s.apply(1, ANR_REDUCED_MOTION, "yes") == ANR_INVALID);
  CHECK(s.apply(1, ANR_EQUIP, "cape") == ANR_INVALID && s.apply(1, ANR_EQUIP, "hat", "a b") == ANR_INVALID);
  CHECK(anr_face(s.ctx, 1, 1, 61, 0) == ANR_INVALID && anr_face(s.ctx, 1, 1, 0, -16) == ANR_INVALID);
  CHECK(anr_face(s.ctx, 1, 1, std::numeric_limits<double>::quiet_NaN(), 0) == ANR_INVALID && anr_face(s.ctx, 1, 2, 0, 0) == ANR_STALE);
  // The test characters have no eyes that close.
  CHECK(s.apply(1, ANR_PLAY, "Wink") == ANR_UNSUPPORTED);

  const anr_placement one = at(1, 0, 0, 64), old = at(1, 0, 0, 64, 7), empty = at(1, 0, 0, 0);
  const anr_placement three[3] = {one, one, one};
  CHECK(anr_frame(s.ctx, three, 3, 0) == ANR_INVALID && anr_frame(s.ctx, three, 2, 0) == ANR_INVALID);
  CHECK(anr_frame(s.ctx, &old, 1, 0) == ANR_STALE && anr_frame(s.ctx, &empty, 1, 0) == ANR_INVALID);
  CHECK(anr_frame(s.ctx, nullptr, 1, 0) == ANR_INVALID && anr_frame(s.ctx, &one, 1, -1) == ANR_INVALID);
  CHECK(anr_frame(s.ctx, &one, 1, std::numeric_limits<double>::quiet_NaN()) == ANR_INVALID);
  OK(anr_frame(s.ctx, &one, 1, 1e9));
  uint8_t few[4];
  CHECK(anr_surface_read(s.surface, few, 4) == ANR_INVALID);
}

TEST("renderer: a hundred contexts and model changes leave everything working") {
  for (int i = 0; i < 100; i++) {
    Stage s(64, 64);
    OK(anr_load(s.ctx, 1, 1, str("test-round")));
    OK(s.apply(1, ANR_EQUIP, "hat"));
    OK(anr_load(s.ctx, 1, 2, str("test-wide")));
    CHECK(s.picture({at(1, 0, 0, 64, 2)}, 0.03).covered() > 300);
    anr_unload(s.ctx, 1, 1);
    anr_unload(s.ctx, 1, 2);
    CHECK(s.picture({}).covered() == 0);
  }
}
