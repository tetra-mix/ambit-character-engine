#include <fstream>
#include <iterator>

#include "check.hpp"
#include "model/model.hpp"

using namespace ace;

namespace {

std::vector<uint8_t> readFile(const std::string& path) {
  std::ifstream f(path, std::ios::binary);
  return {std::istreambuf_iterator<char>(f), {}};
}

const std::vector<uint8_t>& cat() {
  static std::vector<uint8_t> bytes = readFile(ACE_REPO_ROOT "/3Dmodels/cat/SoftCat.glb");
  return bytes;
}

const std::vector<Binding> kCatBindings = {
    {0, "Eye.L", "Blink"}, {0, "Glint.L", "Blink"}, {1, "Eye.R", "Blink"}, {1, "Glint.R", "Blink"}};

size_t morphCount(const ModelData& m) {
  size_t n = 0;
  for (const Primitive& p : m.primitives) n += p.morphs.size();
  return n;
}

}

TEST("the cat loads with both eyes bound") {
  ModelData m;
  LoadResult r = loadModel(cat().data(), cat().size(), kCatBindings, m);
  CHECK(r.status == LoadStatus::Ok);
  CHECK(r.warnings.empty());
  CHECK(m.caps.eye[0] && m.caps.eye[1]);
  CHECK(m.primitives.size() == 26);
  CHECK(morphCount(m) == 4);
  CHECK(m.frame.height > 0);
  CHECK(m.frame.radius >= m.frame.height * 0.5f);
}

TEST("a missing binding disables only that side and warns") {
  std::vector<Binding> bindings = kCatBindings;
  bindings[1].node = "Glint.X";
  ModelData m;
  LoadResult r = loadModel(cat().data(), cat().size(), bindings, m);
  CHECK(r.status == LoadStatus::Ok);
  CHECK(r.warnings.size() == 1);
  CHECK(!m.caps.eye[0]);
  CHECK(m.caps.eye[1]);
  CHECK(morphCount(m) == 2);
}

TEST("the sphere loads without expressions") {
  std::vector<uint8_t> bytes = readFile(ACE_REPO_ROOT "/runtime/test/fixtures/sphere.glb");
  ModelData m;
  LoadResult r = loadModel(bytes.data(), bytes.size(), kCatBindings, m);
  CHECK(r.status == LoadStatus::Ok);
  CHECK(r.warnings.size() == 4);
  CHECK(!m.caps.eye[0] && !m.caps.eye[1]);
  CHECK_NEAR(m.frame.height, 1.0, 1e-5);
  CHECK_NEAR(m.frame.radius, 0.5, 1e-5);
}

TEST("broken input is rejected as an invalid model") {
  ModelData m;
  const uint8_t junk[16] = {'n', 'o', 'p', 'e'};
  CHECK(loadModel(junk, sizeof junk, {}, m).status == LoadStatus::InvalidModel);
  CHECK(loadModel(cat().data(), cat().size() / 2, {}, m).status == LoadStatus::InvalidModel);
}

TEST("binding one morph to both eyes keeps the first eye and warns") {
  ModelData m;
  LoadResult r = loadModel(cat().data(), cat().size(), {{0, "Eye.L", "Blink"}, {1, "Eye.L", "Blink"}}, m);
  CHECK(r.status == LoadStatus::Ok);
  CHECK(r.warnings.size() == 1);
  CHECK(m.caps.eye[0] && !m.caps.eye[1]);
}
