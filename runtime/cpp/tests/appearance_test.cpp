#include "appearance/appearance.hpp"

#include <fstream>
#include <glm/geometric.hpp>
#include <iterator>

#include "check.hpp"
#include "render/draw_list.hpp"
#include "session/session.hpp"

using namespace ace;

namespace {

std::vector<uint8_t> fixture(const std::string& path) {
  std::ifstream f(ACE_REPO_ROOT "/runtime/test/fixtures/" + path, std::ios::binary);
  return {std::istreambuf_iterator<char>(f), {}};
}

const std::vector<AnchorSpec> kAnchors = {{"head", "Head", {0, 1, 0}}, {"ear.left", "Head", {1, 0, 0}}, {"inside", "Head", {0, 0, 0}}};
const std::vector<Binding> kEyes = {{0, "Eye.L", "Blink"}, {1, "Eye.R", "Blink"}};

ModelData load(const std::string& path, const std::vector<Binding>& bindings = {}, const Shape& shape = {},
               const std::vector<AnchorSpec>& anchors = {}) {
  const std::vector<uint8_t> bytes = fixture(path + "/model.glb");
  ModelData data;
  CHECK(loadModel(bytes.data(), bytes.size(), bindings, data, anchors, shape).status == LoadStatus::Ok);
  return data;
}

ModelData doll(const Shape& shape = {}) { return load("packages/doll", {}, shape, kAnchors); }

float reach(const ModelData& m) {
  float x = 0.0f;
  for (const Primitive& p : m.primitives) {
    for (size_t i = 0; i < p.position.size(); i += 3) x = std::max(x, p.position[i]);
  }
  return x;
}

glm::vec3 anchorAt(const ModelData& m, const std::string& name) {
  for (const Anchor& a : m.anchors) {
    if (a.name == name) return glm::vec3(a.matrix[3]);
  }
  CHECK(false);
  return {};
}

struct Dressed {
  Session session{1};
  explicit Dressed(ModelDescription d = {}) {
    d.anchors = kAnchors;
    d.fit.measurements = {{"headWidth", 1.0f}};
    session.setModel(doll(), d);
  }
  Part part(int id, const std::string& path, PartDescription d = {}) {
    return makePart(id, load(path, d.bindings), d, session.frame());
  }
};

}

TEST("a shape is worked into the vertices in both directions, and the frame stays") {
  const ModelData rest = doll(), wide = doll({{"FaceWidth", 1.0f}}), narrow = doll({{"FaceWidth", -1.0f}});
  CHECK(rest.targets == std::vector<std::string>{"FaceWidth"});
  CHECK_NEAR(reach(rest), 1.0, 1e-5);
  CHECK_NEAR(reach(wide), 1.2, 1e-5);
  CHECK_NEAR(reach(narrow), 0.8, 1e-5);
  CHECK_NEAR(wide.frame.hi.x, rest.frame.hi.x, 1e-5);
  CHECK_NEAR(wide.frame.radius, rest.frame.radius, 1e-5);
  CHECK(wide.primitives[0].morphs.empty());
}

TEST("a shape a model does not have changes nothing") {
  const ModelData rest = doll(), other = doll({{"EyeSize", 1.0f}});
  CHECK(rest.primitives[0].position == other.primitives[0].position);
  CHECK(rest.primitives[0].normal == other.primitives[0].normal);
}

TEST("anchors follow the surface near them") {
  const ModelData wide = doll({{"FaceWidth", 1.0f}});
  CHECK_NEAR(anchorAt(wide, "ear.left").x, 1.2, 5e-3);
  CHECK(glm::length(anchorAt(wide, "head") - glm::vec3(0, 1, 0)) < 5e-3f);
  CHECK(glm::length(anchorAt(wide, "inside")) < 0.21f);
}

TEST("an expression target is left to the expression, and the shape still applies next to it") {
  const ModelData eyes = load("parts/eyes-round", kEyes, {{"Blink", 1.0f}, {"FaceWidth", 1.0f}});
  CHECK(eyes.caps.face[0] && eyes.caps.face[1]);
  CHECK(eyes.primitives[0].morphs.size() == 1);
  CHECK(eyes.targets == std::vector<std::string>{"FaceWidth"});
  CHECK_NEAR(reach(eyes), 0.51 * 1.2, 1e-4);
}

TEST("parts bring their expressions, and take them away again") {
  Dressed d;
  CHECK(!d.session.supportsExpression(0));
  d.session.setParts({d.part(7, "parts/eyes-round", {kEyes, {}})});
  CHECK(d.session.supportsExpression(0) && d.session.supportsExpression(1));
  CHECK(d.session.supports(Motion::Wink));
  CHECK(d.session.setExpression(0, 1.0f));
  d.session.tick(0.5f);
  const RenderSnapshot s = d.session.snapshot();
  CHECK(s.parts.size() == 1 && s.parts[0].part == 7);
  CHECK_NEAR(s.face[0], 1.0, 1e-5);
  d.session.setParts({});
  CHECK(!d.session.supportsExpression(0));
  CHECK(d.session.snapshot().parts.empty());
}

TEST("a part brings an expression with a name of the character, and takes it away again") {
  Dressed d;
  d.session.setParts({d.part(7, "parts/eyes-round", {{{kFaceCount + 1, "Eye.L", "Blink"}}, {}})});
  CHECK(d.session.supportsExpression(kFaceCount + 1) && !d.session.supportsExpression(kFaceCount));
  CHECK(d.session.setExpression(kFaceCount + 1, 1.0f));
  d.session.tick(0.5f);
  CHECK_NEAR(d.session.snapshot().face[kFaceCount + 1], 1.0, 1e-5);
  d.session.setParts({});
  CHECK(!d.session.supportsExpression(kFaceCount + 1));
}

TEST("the eyelids give way to an expression that shapes the eyes, as long as something shows it") {
  const PartDescription smiling{{{0, "Eye.L", "Blink"}, {1, "Eye.R", "Blink"}, {kFaceCount, "Eye.L", "FaceWidth"}}, {}};
  for (bool overrides : {true, false}) {
    ModelDescription description;
    if (overrides) description.overrideBlink = 1u << kFaceCount;
    Dressed d(description);
    d.session.setParts({d.part(1, "parts/eyes-round", smiling)});
    d.session.setExpression(0, 0.8f);
    d.session.setExpression(kFaceCount, 0.5f);
    d.session.tick(0.5f);
    CHECK_NEAR(d.session.snapshot().face[0], overrides ? 0.4 : 0.8, 1e-5);
    CHECK_NEAR(d.session.snapshot().face[kFaceCount], 0.5, 1e-5);
    d.session.setExpression(kFaceCount, 1.0f);
    CHECK_NEAR(d.session.snapshot().face[0], overrides ? 0.0 : 0.8, 1e-5);
    d.session.setParts({d.part(2, "parts/eyes-round", {kEyes, {}})});
    CHECK_NEAR(d.session.snapshot().face[0], 0.8, 1e-5);
  }
}

TEST("exchanging a part does not stop a motion") {
  Dressed d;
  d.session.setParts({d.part(1, "parts/eyes-round", {kEyes, {}})});
  CHECK(d.session.play(Motion::LittleHop, 1.0f, 1.0f) == PlayResult::Started);
  d.session.tick(0.1f);
  d.session.setParts({d.part(2, "parts/eyes-flat", {kEyes, {}})});
  d.session.setShape(doll({{"FaceWidth", 0.5f}}));
  d.session.setMeasurements({{"headWidth", 1.1f}});
  d.session.tick(0.1f);
  for (const Event& e : d.session.takeEvents()) CHECK(e.type != EventType::End);
}

TEST("a color goes to the material of that name, on the character and on its parts") {
  Dressed d;
  d.session.setParts({d.part(1, "parts/hair-cap")});
  d.session.setColors({{"Hair", glm::vec3(1, 0, 0), std::nullopt}, {"Skin", glm::vec3(0, 1, 0), 0.5f}, {"Horn", glm::vec3(1), {}}});
  RenderSnapshot s = d.session.snapshot();
  CHECK(s.materials.size() == 1 && s.materials[0].color == glm::vec3(0, 1, 0));
  CHECK(s.parts[0].materials.size() == 1 && s.parts[0].materials[0].color == glm::vec3(1, 0, 0));
  d.session.setParts({d.part(2, "parts/hair-tall")});
  s = d.session.snapshot();
  CHECK(s.parts[0].materials.size() == 1);
}

TEST("tall hair widens the picture but does not scale the character") {
  Dressed d;
  const RenderSnapshot before = d.session.snapshot();
  d.session.setParts({d.part(1, "parts/hair-tall")});
  const RenderSnapshot first = d.session.snapshot();
  d.session.tick(1.0f);
  const RenderSnapshot after = d.session.snapshot();
  CHECK(after.extent.top > before.extent.top + 0.2f);
  CHECK_NEAR(after.extent.top, first.extent.top, 1e-6);
  CHECK_NEAR(glm::length(glm::vec3(after.root[0])), glm::length(glm::vec3(before.root[0])), 0.05);
}

TEST("hair changes under a hat, also when a behavior puts the hat on") {
  Dressed d;
  d.session.setParts({d.part(1, "parts/hair-tall", {{}, {{"scalp", {"Hair"}, {"HairUnderHat"}}}})});
  const std::vector<uint8_t> loose = {0, 1}, covered = {1, 0};
  CHECK(d.session.snapshot().parts[0].hidden == loose);
  const std::vector<uint8_t> bytes = fixture("sphere.glb");
  ModelData ball;
  CHECK(loadAccessory(bytes.data(), bytes.size(), ball).status == LoadStatus::Ok);
  const int hat = d.session.addAsset({"head"}, ball, true);
  d.session.addCover(hat, "scalp");
  const int band = d.session.addAsset({"head"}, ball, true);
  AttachSpec spec;
  spec.asset = hat;
  spec.anchor = "head";
  spec.slot = "headwear";
  spec.asset = band;
  CHECK(d.session.attach(2, spec) == AttachStatus::Ok);
  d.session.tick(0.3f);
  CHECK(d.session.snapshot().parts[0].hidden == loose);
  spec.asset = hat;
  spec.transition = Transition::Scale;
  CHECK(d.session.attach(1, spec) == AttachStatus::Ok);
  CHECK(d.session.snapshot().parts[0].hidden == loose);
  d.session.tick(0.3f);
  CHECK(d.session.snapshot().parts[0].hidden == covered);
  d.session.detach(1);
  d.session.tick(0.3f);
  CHECK(d.session.snapshot().parts[0].hidden == loose);

  BehaviorDefinition b;
  SlotAsset slot;
  slot.slot = "headwear";
  slot.asset = hat;
  slot.transition = Transition::Instant;
  b.accessories = {slot};
  CHECK(d.session.setBehavior(Activity::Working, b));
  d.session.setActivity(Activity::Working);
  d.session.tick(0.1f);
  CHECK(d.session.snapshot().parts[0].hidden == covered);
}

TEST("a shape moves what is worn and scales it with the measurements") {
  Dressed d;
  const std::vector<uint8_t> bytes = fixture("sphere.glb");
  ModelData ball;
  CHECK(loadAccessory(bytes.data(), bytes.size(), ball).status == LoadStatus::Ok);
  AssetDefaults defaults{"ear.left"};
  defaults.fit = Fit{"headWidth", 1.0f, 1.0f};
  AttachSpec spec;
  spec.asset = d.session.addAsset(defaults, ball, true);
  spec.anchor = "ear.left";
  d.session.attach(1, spec);
  const glm::mat4 before = d.session.snapshot().items[0].matrix;
  d.session.setShape(doll({{"FaceWidth", 1.0f}}));
  d.session.setMeasurements({{"headWidth", 1.2f}});
  const glm::mat4 after = d.session.snapshot().items[0].matrix;
  CHECK_NEAR(after[3].x - before[3].x, 0.1, 5e-3);
  CHECK_NEAR(glm::length(glm::vec3(after[0])) / glm::length(glm::vec3(before[0])), 1.2, 1e-3);
}

TEST("a new model starts without parts and colors") {
  Dressed d;
  d.session.setParts({d.part(1, "parts/hair-cap")});
  d.session.setColors({{"Skin", glm::vec3(0), {}}});
  d.session.setModel(doll(), {});
  CHECK(d.session.snapshot().parts.empty());
  CHECK(d.session.snapshot().materials.empty());
}

TEST("a hidden primitive is not drawn") {
  const std::vector<PrimitiveLook> looks(3);
  const std::vector<uint8_t> hidden = {0, 1, 0};
  DrawItem item{1, &looks, glm::mat4(1.0f)};
  item.hidden = &hidden;
  const View v = makeView({0, 0, 1, 1}, glm::mat4(1.0f), {item});
  CHECK(v.opaque.size() == 2 && v.opaque[1].primitive == 2);
}
