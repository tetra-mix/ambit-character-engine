#include "scene/scene.hpp"

#include "check.hpp"
#include "core/names.hpp"
#include "scenario.hpp"

using namespace ace;

namespace {

const scenario::Files& files() {
  static scenario::Files f(ACE_REPO_ROOT);
  return f;
}

/** Counts instead of drawing. */
struct FakeStore : MeshStore {
  int next = 1, uploads = 0;
  bool broken = false;
  std::vector<int> alive;
  int upload(const ModelData&) override {
    if (broken) return 0;
    uploads++;
    alive.push_back(next);
    return next++;
  }
  void release(int mesh) override {
    CHECK(std::erase(alive, mesh) == 1);
  }
};

CharacterAsset boy() {
  return {"boy", scenario::boyDescription(), {}, [] { return files().boy; }};
}
CharacterAsset ball() {
  return {"ball", scenario::ballDescription(), {}, [] { return files().ball; }};
}
AccessoryAsset hat() {
  return {"hat", {"head", {}, FollowMode::Rigid, "hat", {}}, {}, [] { return files().hat; }};
}
AccessoryAsset onNeck() {
  return {"scarf", {"neck", {}, FollowMode::Rigid, "scarf", {}}, {}, [] { return files().hat; }};
}

template <class Fn>
bool refused(SceneError::Kind kind, Fn&& fn) {
  try {
    fn();
  } catch (const SceneError& e) {
    return e.kind == kind;
  }
  return false;
}

using Kind = SceneError::Kind;
const PixelRect kRect{0, 0, 100, 100};

/** Where the depth of a point in the scene lands. */
float depthOf(const glm::mat4& projection, float z) { return (projection * glm::vec4(0, 0, z, 1)).z; }

}

TEST("scene: characters with the same model share its mesh, and the last one takes it along") {
  FakeStore store;
  Scene scene(store);
  scene.load({1, 1}, boy());
  scene.load({2, 1}, boy());
  CHECK(store.uploads == 1);
  scene.equip({1, 1}, "headwear", hat());
  scene.equip({2, 1}, "headwear", hat());
  CHECK(store.uploads == 2 && store.alive.size() == 2);
  scene.unload({1, 1});
  CHECK(store.alive.size() == 2);
  scene.unload({2, 1});
  CHECK(store.alive.empty());
}

TEST("scene: characters with the same model do not move in step") {
  FakeStore store;
  Scene scene(store);
  scene.load({1, 1}, boy());
  scene.load({2, 1}, boy());
  const std::vector<ActorPlacement> both{{{1, 1}, kRect}, {{2, 1}, kRect}};
  int different = 0;
  for (int i = 0; i < 1200; i++) {
    scene.tick(both, 1.0f / 30.0f);
    const std::vector<View> views = scene.views(both, ClipDepth::ZeroToOne);
    for (size_t c = 0; c < views[0].opaque.size(); c++) different += views[0].opaque[c].weights != views[1].opaque[c].weights;
  }
  CHECK(different > 0);
}

TEST("scene: only a later generation replaces a character, and commands to an older one are stale") {
  FakeStore store;
  Scene scene(store);
  scene.load({1, 5}, boy());
  CHECK(refused(Kind::Stale, [&] { scene.load({1, 5}, ball()); }));
  CHECK(refused(Kind::Stale, [&] { scene.load({1, 4}, ball()); }));
  scene.load({1, 6}, ball());
  CHECK(store.alive.size() == 1);
  CHECK(refused(Kind::Stale, [&] { scene.setActivity({1, 5}, Activity::Working); }));
  CHECK(refused(Kind::Stale, [&] { scene.tick({{{1, 5}, kRect}}, 0.1f); }));
  scene.unload({1, 5});
  scene.setActivity({1, 6}, Activity::Working);
  scene.unload({1, 6});
  CHECK(refused(Kind::Stale, [&] { scene.play({1, 6}, Motion::Wave); }));
}

TEST("scene: a load that fails keeps the character that was there") {
  FakeStore store;
  Scene scene(store);
  scene.load({1, 1}, boy());
  CharacterAsset broken = ball();
  broken.read = [] { return std::vector<uint8_t>{1, 2, 3}; };
  CHECK(refused(Kind::Invalid, [&] { scene.load({1, 2}, broken); }));
  store.broken = true;
  CHECK(refused(Kind::Gpu, [&] { scene.load({1, 2}, ball()); }));
  store.broken = false;
  scene.tick({{{1, 1}, kRect}}, 0.1f);
  scene.load({1, 2}, ball());
  CHECK(store.alive.size() == 1);
}

TEST("scene: a slot holds one accessory, and what nobody wears is let go") {
  FakeStore store;
  Scene scene(store);
  scene.load({1, 1}, boy());
  const std::vector<ActorPlacement> one{{{1, 1}, kRect}};
  auto drawn = [&] {
    scene.tick(one, 0.1f);
    return scene.views(one, ClipDepth::ZeroToOne)[0].opaque.size();
  };
  const size_t bare = drawn();
  scene.equip({1, 1}, "headwear", hat());
  const size_t dressed = drawn();
  CHECK(dressed > bare);
  scene.equip({1, 1}, "headwear", hat());
  CHECK(drawn() == dressed && store.uploads == 2);
  scene.equip({1, 1}, "neckwear", onNeck());
  CHECK(drawn() > dressed && store.alive.size() == 3);
  CHECK(scene.remove({1, 1}, "headwear") && scene.remove({1, 1}, "neckwear") && !scene.remove({1, 1}, "neckwear"));
  CHECK(drawn() == bare && store.alive.size() == 1);
}

TEST("scene: an accessory that does not fit leaves nothing behind") {
  FakeStore store;
  Scene scene(store);
  scene.load({1, 1}, ball());
  CHECK(refused(Kind::Unsupported, [&] { scene.equip({1, 1}, "neckwear", onNeck()); }));
  CHECK(store.alive.size() == 1);
  CHECK(!scene.remove({1, 1}, "neckwear"));
}

TEST("scene: who is not placed stands still, and nobody is placed twice") {
  FakeStore store;
  Scene scene(store);
  scene.load({1, 1}, boy());
  scene.load({2, 1}, boy());
  const std::vector<ActorPlacement> first{{{1, 1}, kRect}}, second{{{2, 1}, kRect}};
  const glm::mat4 before = scene.views(second, ClipDepth::ZeroToOne)[0].opaque[0].matrix;
  for (int i = 0; i < 20; i++) scene.tick(first, 0.05f);
  CHECK(scene.views(second, ClipDepth::ZeroToOne)[0].opaque[0].matrix == before);
  for (int i = 0; i < 20; i++) scene.tick(second, 0.05f);
  CHECK(scene.views(second, ClipDepth::ZeroToOne)[0].opaque[0].matrix != before);
  CHECK(refused(Kind::Invalid, [&] { scene.tick({first[0], first[0]}, 0.1f); }));
  CHECK(refused(Kind::Invalid, [&] { scene.tick({{{1, 1}, {0, 0, 0, 10}}}, 0.1f); }));
}

TEST("draw list: each view has its own part of the depth range, and a later one is in front") {
  const Ortho o{-1, 1, -1, 1, -2, 2};
  for (ClipDepth clip : {ClipDepth::MinusOneToOne, ClipDepth::ZeroToOne}) {
    const float lo = clip == ClipDepth::ZeroToOne ? 0.0f : -1.0f, mid = clip == ClipDepth::ZeroToOne ? 0.5f : 0.0f;
    const glm::mat4 one = viewProjection(o, clip), back = viewProjection(o, clip, 0, 2), front = viewProjection(o, clip, 1, 2);
    CHECK_NEAR(depthOf(one, 2), lo, 1e-6);
    CHECK_NEAR(depthOf(one, -2), 1, 1e-6);
    CHECK_NEAR(depthOf(front, 2), lo, 1e-6);
    CHECK_NEAR(depthOf(front, -2), mid, 1e-6);
    CHECK_NEAR(depthOf(back, 2), mid, 1e-6);
    CHECK_NEAR(depthOf(back, -2), 1, 1e-6);
  }
}

TEST("draw list: blended primitives come last, from back to front, with the overrides applied") {
  PrimitiveLook solid, glass;
  solid.material = 0;
  glass.blend = true;
  const std::vector<PrimitiveLook> looks{glass, solid};
  glm::mat4 near(1.0f), far(1.0f);
  near[3][2] = 1.0f;
  far[3][2] = -1.0f;
  const std::vector<MaterialOverride> faded{{0, glm::vec3(0.5f), 0.25f}};
  const View v = makeView(kRect, glm::mat4(1.0f), {{7, &looks, near}, {8, &looks, far, nullptr, &faded}});
  CHECK(v.opaque.size() == 1 && v.opaque[0].mesh == 7 && v.opaque[0].primitive == 1);
  CHECK(v.blended.size() == 3 && v.blended[0].mesh == 8 && v.blended[1].mesh == 8 && v.blended[2].mesh == 7);
  CHECK(v.blended[1].base == glm::vec4(0.5f, 0.5f, 0.5f, 0.25f));
}

TEST("names: the first, the last and an unknown one") {
  CHECK(activityNamed("None") == Activity::None && activityNamed("Throttled") == Activity::Throttled);
  CHECK(motionNamed("Breathe") == Motion::Breathe && motionNamed("BusyAugerWalk") == Motion::BusyAugerWalk);
  CHECK(!activityNamed("thinking") && !motionNamed(""));
}
