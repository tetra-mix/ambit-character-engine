#include <fstream>
#include <iterator>

#include "check.hpp"
#include <glm/gtc/quaternion.hpp>

#include "model/model.hpp"

using namespace ace;

namespace {

std::vector<uint8_t> readFile(const std::string& path) {
  std::ifstream f(path, std::ios::binary);
  return {std::istreambuf_iterator<char>(f), {}};
}

const std::vector<uint8_t>& boy() {
  static std::vector<uint8_t> bytes = readFile(ACE_REPO_ROOT "/3Dmodels/boy/model.glb");
  return bytes;
}

const std::vector<Binding> kBoyBindings = {
    {0, "Eye.L", "Blink"}, {0, "Glint.L", "Blink"}, {1, "Eye.R", "Blink"}, {1, "Glint.R", "Blink"}};

size_t morphCount(const ModelData& m) {
  size_t n = 0;
  for (const Primitive& p : m.primitives) n += p.morphs.size();
  return n;
}

}

TEST("the boy loads with both eyes bound") {
  ModelData m;
  LoadResult r = loadModel(boy().data(), boy().size(), kBoyBindings, m);
  CHECK(r.status == LoadStatus::Ok);
  CHECK(r.warnings.empty());
  CHECK(m.caps.face[0] && m.caps.face[1]);
  CHECK(m.primitives.size() == 12);
  CHECK(morphCount(m) == 4);
  CHECK(m.frame.height > 0);
  CHECK(m.frame.radius >= m.frame.height * 0.5f);
}

TEST("a missing binding disables only that side and warns") {
  std::vector<Binding> bindings = kBoyBindings;
  bindings[1].node = "Glint.X";
  ModelData m;
  LoadResult r = loadModel(boy().data(), boy().size(), bindings, m);
  CHECK(r.status == LoadStatus::Ok);
  CHECK(r.warnings.size() == 1);
  CHECK(!m.caps.face[0]);
  CHECK(m.caps.face[1]);
  CHECK(morphCount(m) == 2);
}

TEST("the sphere loads without expressions") {
  std::vector<uint8_t> bytes = readFile(ACE_REPO_ROOT "/runtime/test/fixtures/sphere.glb");
  ModelData m;
  LoadResult r = loadModel(bytes.data(), bytes.size(), kBoyBindings, m);
  CHECK(r.status == LoadStatus::Ok);
  CHECK(r.warnings.size() == 4);
  CHECK(!m.caps.face[0] && !m.caps.face[1]);
  CHECK_NEAR(m.frame.height, 1.0, 1e-5);
  CHECK_NEAR(m.frame.radius, 0.5, 1e-5);
}

TEST("broken input is rejected as an invalid model") {
  ModelData m;
  const uint8_t junk[16] = {'n', 'o', 'p', 'e'};
  CHECK(loadModel(junk, sizeof junk, {}, m).status == LoadStatus::InvalidModel);
  CHECK(loadModel(boy().data(), boy().size() / 2, {}, m).status == LoadStatus::InvalidModel);
}

TEST("binding one morph to both eyes keeps the first eye and warns") {
  ModelData m;
  LoadResult r = loadModel(boy().data(), boy().size(), {{0, "Eye.L", "Blink"}, {1, "Eye.L", "Blink"}}, m);
  CHECK(r.status == LoadStatus::Ok);
  CHECK(r.warnings.size() == 1);
  CHECK(m.caps.face[0] && !m.caps.face[1]);
}

TEST("anchors resolve from a node, from the scene, and warn when the node is missing") {
  ModelData m;
  glm::quat quarter = glm::angleAxis(glm::radians(90.0f), glm::vec3(0, 1, 0));
  LoadResult r = loadModel(boy().data(), boy().size(), kBoyBindings, m,
                           {{"face", "Head", {0, 12, 420}, {1, 0, 0, 0}},
                            {"side", "", {5, 6, 7}, quarter},
                            {"tail", "Tail", {}, {1, 0, 0, 0}}});
  CHECK(r.status == LoadStatus::Ok);
  CHECK(r.warnings.size() == 1);
  CHECK(r.warnings[0].code == WarningCode::AnchorMissing);
  CHECK(m.anchors.size() == 2);
  CHECK(m.anchors[0].name == "face");
  const float unit = m.frame.height / 968.946f;
  CHECK_NEAR(m.anchors[0].matrix[3].z, 420 * unit, 1e-4);
  CHECK_NEAR(m.anchors[0].matrix[0].x, unit, 1e-6);
  CHECK_NEAR(m.anchors[1].matrix[3].x, 5, 1e-5);
  CHECK_NEAR(m.anchors[1].matrix[2].x, 1, 1e-5);
}

TEST("blend materials are marked for the second pass") {
  std::vector<uint8_t> glasses = readFile(ACE_REPO_ROOT "/3Dmodels/accessories/glasses/model.glb");
  ModelData m;
  CHECK(loadModel(glasses.data(), glasses.size(), {}, m).status == LoadStatus::Ok);
  int blended = 0;
  for (const Primitive& p : m.primitives) blended += p.blend;
  CHECK(blended == 2);
  CHECK(m.primitives.size() == 5);
  CHECK_NEAR(m.frame.hi.x, 285, 1);
}

TEST("brow morphs bind to their own channels next to the eyes") {
  std::vector<uint8_t> bytes = readFile(ACE_REPO_ROOT "/runtime/test/fixtures/face-sphere.glb");
  ModelData m;
  LoadResult r = loadModel(bytes.data(), bytes.size(),
                           {{0, "Ball", "Blink.L"}, {1, "Ball", "Blink.R"}, {2, "Ball", "BrowUp.L"}, {3, "Ball", "BrowUp.R"}}, m);
  CHECK(r.status == LoadStatus::Ok);
  CHECK(r.warnings.empty());
  CHECK(m.caps.face[0] && m.caps.face[1] && m.caps.face[2] && m.caps.face[3]);
  CHECK(morphCount(m) == 4);

  ModelData left;
  loadModel(bytes.data(), bytes.size(), {{2, "Ball", "BrowUp.L"}}, left);
  CHECK(left.caps.face[2] && !left.caps.face[3] && !left.caps.face[0]);
}
