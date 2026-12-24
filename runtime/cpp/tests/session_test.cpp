#include "session/session.hpp"

#include <set>

#include "check.hpp"
#include "render/draw_list.hpp"
#include "scenario.hpp"

using namespace ace;

namespace {

const scenario::Files& files() {
  static scenario::Files f(ACE_REPO_ROOT);
  return f;
}

/** The logic as it stood in wasm/exports.cpp before the session was taken out of it, without the GPU calls. */
class Reference {
 public:
  Reference(uint64_t seed, std::vector<int>& released) : controller(seed), released(released) {}

  void setModel(const ModelData& data, ModelDescription d) {
    frame = data.frame;
    controller.setModel(data.caps, d.config);
    d.fit.height = data.frame.height;
    attachments.setCharacter(d.fit);
    attachments.setAnchors(data.anchors);
    sync();
    extent = extentFrom = extentTo = attachments.extent(frame, controller.behaviorSlots());
    extentT = kEase;
  }
  int addAsset(AssetDefaults d, const ModelData& data, bool held) {
    return attachments.addAsset(std::move(d), data.frame.lo, data.frame.hi, held);
  }
  void holdAsset(int handle, bool held) {
    attachments.setHeld(handle, held);
    sync();
  }
  void dropLeaving(int handle) {
    attachments.dropLeaving(handle);
    sync();
  }
  void attach(int id, const AttachSpec& spec) {
    AttachStatus status = attachments.attach(id, spec);
    sync();
    if (status == AttachStatus::Ok) retarget();
  }
  void detach(int id) {
    bool ok = attachments.detach(id);
    sync();
    if (ok) retarget();
  }
  void setVisible(int id, bool visible) {
    attachments.setVisible(id, visible);
    sync();
  }
  void setTransform(int id, std::optional<glm::vec3> p, std::optional<glm::quat> r, std::optional<glm::vec3> s) {
    if (attachments.setTransform(id, p, r, s)) retarget();
  }
  void setBehavior(Activity a, BehaviorDefinition d) {
    controller.setBehavior(a, std::move(d));
    sync();
    retarget();
  }
  void resetBehavior(Activity a) {
    controller.setBehavior(a, std::nullopt);
    sync();
    retarget();
  }
  void setActivity(Activity a) {
    controller.setActivity(a);
    sync();
  }
  void play(Motion m, float speed, float intensity) { controller.play(m, speed, intensity); }
  void setExpression(int face, std::optional<float> w) { controller.setExpression(face, w); }
  void setProfile(const Profile& p) { controller.setProfile(p); }
  void interact(const std::optional<Group>& g) { controller.interact(g); }
  void setPointer(float yaw, float pitch) { controller.setPointer(yaw, pitch); }
  void stop() {
    controller.stop();
    sync();
  }
  void setHalted(bool halted) {
    controller.setHalted(halted);
    sync();
  }
  void setReducedMotion(bool reduced) {
    controller.setReducedMotion(reduced);
    sync();
  }
  void tick(float dt) {
    controller.update(dt);
    attachments.update(dt);
    sync();
    attachments.simulate(controller.pose(), frame, dt);
    if (extentT < kEase) {
      extentT = std::min(kEase, extentT + dt);
      float a = smoothstep01(extentT / kEase);
      extent.radius = extentFrom.radius + (extentTo.radius - extentFrom.radius) * a;
      extent.top = extentFrom.top + (extentTo.top - extentFrom.top) * a;
    }
  }
  RenderSnapshot snapshot() const {
    Pose pose = controller.pose();
    RenderSnapshot s;
    s.root = rootMatrix(pose, frame);
    std::copy(std::begin(pose.face), std::end(pose.face), s.face);
    s.items = attachments.renderItems(pose, frame);
    s.extent = extent;
    s.jumpHeight = controller.config().jumpHeight;
    return s;
  }
  std::vector<Event> takeEvents() { return controller.takeEvents(); }

 private:
  static constexpr float kEase = 0.3f;

  void sync() {
    attachments.setClock(controller.halted(), controller.reducedMotion());
    if (controller.accessoriesVersion() != accessoriesVersion) {
      accessoriesVersion = controller.accessoriesVersion();
      attachments.setBehaviorAttachments(controller.behaviorAccessories());
    }
    for (int handle : attachments.collect(controller.behaviorSlots())) released.push_back(handle);
  }
  void retarget() {
    Extent target = attachments.extent(frame, controller.behaviorSlots());
    if (controller.halted()) {
      extent = extentFrom = extentTo = target;
      extentT = kEase;
      return;
    }
    extentFrom = extent;
    extentTo = target;
    extentT = 0.0f;
  }

  Controller controller;
  AttachmentManager attachments;
  Frame frame;
  std::vector<int>& released;
  uint32_t accessoriesVersion = 0;
  Extent extent, extentFrom, extentTo;
  float extentT = kEase;
};

ModelData parsed(const std::vector<uint8_t>& bytes, const ModelDescription& d) {
  ModelData data;
  CHECK(loadModel(bytes.data(), bytes.size(), d.bindings, data, d.anchors).status == LoadStatus::Ok);
  return data;
}

struct Boy {
  std::vector<int> released;
  Session session;

  explicit Boy(uint64_t seed = 1) : session(seed, [this](int handle) { released.push_back(handle); }) {
    ModelDescription d = scenario::boyDescription();
    ModelData data = parsed(files().boy, d);
    CHECK(session.setModel(data, std::move(d)).empty());
  }

  int hat(bool held = true) {
    ModelData data;
    CHECK(loadAccessory(files().hat.data(), files().hat.size(), data).status == LoadStatus::Ok);
    return session.addAsset({"head", {}, FollowMode::Rigid, "hat", {}}, data, held);
  }
};

AttachSpec wear(int asset, const char* anchor, const char* slot, Transition transition = Transition::Instant) {
  AttachSpec s;
  s.asset = asset;
  s.anchor = anchor;
  s.slot = slot;
  s.transition = transition;
  return s;
}

}

TEST("a minute with the session gives the same pictures, events and releases as the code it came from") {
  for (uint64_t seed : {1u, 7u}) {
    std::vector<int> a, b;
    Session session(seed, [&](int handle) { a.push_back(handle); });
    Reference reference(seed, b);
    std::vector<scenario::Frame> got = scenario::run(session, a, files());
    std::vector<scenario::Frame> wanted = scenario::run(reference, b, files());
    size_t same = 0, attached = 0, events = 0, released = 0;
    for (size_t i = 0; i < wanted.size(); i++) {
      same += got[i].values == wanted[i].values && got[i].assets == wanted[i].assets && got[i].events == wanted[i].events &&
              got[i].released == wanted[i].released;
      attached += wanted[i].assets.size();
      events += wanted[i].events.size() / 3;
      released += wanted[i].released.size();
    }
    CHECK(wanted.size() == 3600 && same == wanted.size());
    // The script would prove nothing if nothing happened in it.
    CHECK(attached > 3000 && events > 40 && released == 3);
  }
}

TEST("every activity and every motion runs on both fixtures") {
  for (bool ball : {false, true}) {
    ModelDescription d = ball ? scenario::ballDescription() : scenario::boyDescription();
    ModelData data = parsed(ball ? files().ball : files().boy, d);
    Session session(3);
    session.setModel(data, std::move(d));
    int unsupported = 0;
    std::set<int> started;
    for (int m = 0; m < kMotionCount; m++) {
      session.setActivity(Activity(m % kActivityCount));
      unsupported += session.play(Motion(m), 1, 1) == PlayResult::Unsupported;
      for (int i = 0; i < 40; i++) session.tick(0.1f);
      for (const Event& e : session.takeEvents()) started.insert(int(e.motion));
      const RenderSnapshot s = session.snapshot();
      for (int c = 0; c < 4; c++) {
        for (int r = 0; r < 4; r++) CHECK(std::isfinite(s.root[c][r]));
      }
      for (float w : s.face) CHECK(w >= -1e-4f && w <= 1.0001f);
    }
    // Breathe and Float are always on and report no events. The boy has no brows.
    CHECK(unsupported == (ball ? 0 : 1));
    CHECK(int(started.size()) == kMotionCount - 2 - unsupported);
  }
}

TEST("a model that cannot be read leaves the session as it was") {
  Boy boy;
  int hat = boy.hat();
  CHECK(boy.session.attach(1, wear(hat, "head", "headwear")) == AttachStatus::Ok);
  boy.session.tick(0.1f);
  const RenderSnapshot before = boy.session.snapshot();
  ModelData data;
  CHECK(loadModel(files().boy.data(), files().boy.size() / 2, {}, data).status == LoadStatus::InvalidModel);
  const RenderSnapshot after = boy.session.snapshot();
  CHECK(after.root == before.root && after.items.size() == 1 && after.items[0].matrix == before.items[0].matrix);
  CHECK(after.modelGeneration == 1 && after.frameNo == 1);
  CHECK(boy.released.empty());
}

TEST("a new model keeps what is worn, warns about a missing anchor, and brings its own framing") {
  Boy boy;
  int hat = boy.hat();
  boy.session.attach(1, wear(hat, "head", "headwear"));
  boy.session.attach(2, wear(hat, "neck", "scarf"));
  const RenderSnapshot before = boy.session.snapshot();
  CHECK(before.items.size() == 2);
  CHECK_NEAR(before.jumpHeight, 0.15, 1e-6);

  ModelDescription d = scenario::ballDescription();
  ModelData data = parsed(files().ball, d);
  std::vector<Warning> warnings = boy.session.setModel(data, std::move(d));
  CHECK(warnings.size() == 1 && warnings[0].code == WarningCode::AnchorMissing);
  const RenderSnapshot after = boy.session.snapshot();
  CHECK(after.items.size() == 1);
  CHECK(after.modelGeneration == 2);
  CHECK_NEAR(after.jumpHeight, 0.25, 1e-6);
  CHECK(boy.session.anchorNames() == std::vector<std::string>({"head", "face"}));
  CHECK(!boy.session.hasMeasurement("headWidth"));

  // What is drawn uses the values in the snapshot, so a host needs no constants of its own.
  const Ortho drawn = framing(after, 1.5f), wanted = framing(after.extent, 0.25f, 1.5f);
  CHECK(drawn.left == wanted.left && drawn.top == wanted.top && drawn.bottom == wanted.bottom && drawn.far == wanted.far);
  CHECK((drawn.right - drawn.left) / (drawn.top - drawn.bottom) > 1.4999f);
}

TEST("the framing eases towards a new accessory, and jumps there while halted") {
  Boy boy;
  int hat = boy.hat();
  const float bare = boy.session.snapshot().extent.top;
  boy.session.attach(1, wear(hat, "head", "headwear"));
  CHECK(boy.session.snapshot().extent.top == bare);
  boy.session.tick(0.1f);
  const float part = boy.session.snapshot().extent.top;
  for (int i = 0; i < 5; i++) boy.session.tick(0.1f);
  const float full = boy.session.snapshot().extent.top;
  CHECK(bare < part && part < full);

  boy.session.setHalted(true);
  boy.session.detach(1);
  CHECK_NEAR(boy.session.snapshot().extent.top, bare, 1e-6);
}

TEST("an asset is released once, when its last use is gone") {
  Boy boy;
  int hat = boy.hat();
  CHECK(boy.session.assetMaterials(hat) && !boy.session.assetMaterials(hat)->empty());
  boy.session.attach(1, wear(hat, "head", "headwear", Transition::Pop));
  BehaviorDefinition d;
  SlotAsset slot;
  slot.slot = "headwear";
  slot.asset = hat;
  slot.anchor = "head";
  d.accessories = {slot};
  CHECK(boy.session.setBehavior(Activity::Searching, d));
  boy.session.holdAsset(hat, false);
  boy.session.detach(1);
  for (int i = 0; i < 10; i++) boy.session.tick(0.1f);
  CHECK(boy.released.empty() && boy.session.assetAlive(hat));
  boy.session.resetBehavior(Activity::Searching);
  CHECK(boy.released == std::vector<int>{hat});
  CHECK(!boy.session.assetAlive(hat) && !boy.session.assetMaterials(hat));
  CHECK(!boy.session.setBehavior(Activity::Searching, d));
  CHECK(boy.session.attach(2, wear(hat, "head", "headwear")) == AttachStatus::UnknownAsset);
}

TEST("only 32 assets are alive at once") {
  Boy boy;
  for (int i = 0; i < 32; i++) CHECK(boy.hat() > 0);
  CHECK(boy.hat() == 0);
  ModelData data;
  CHECK(loadAccessory(files().hat.data(), kMaxAssetBytes + 1, data).status == LoadStatus::UnsupportedModel);
}

TEST("halted and reduced motion hold the session still") {
  Boy boy;
  boy.session.setActivity(Activity::Working);
  boy.session.setHalted(true);
  CHECK(boy.session.play(Motion::LittleHop, 1, 1) == PlayResult::Blocked);
  const RenderSnapshot before = boy.session.snapshot();
  for (int i = 0; i < 50; i++) boy.session.tick(0.1f);
  CHECK(boy.session.snapshot().root == before.root);
  CHECK(boy.session.takeEvents().empty());

  boy.session.setHalted(false);
  boy.session.setReducedMotion(true);
  float highest = 0.0f;
  for (int i = 0; i < 300; i++) {
    boy.session.tick(0.1f);
    const RenderSnapshot s = boy.session.snapshot();
    highest = std::max(highest, std::fabs(s.root[0][1]));
  }
  CHECK(highest < 0.01f * std::fabs(before.root[0][0]));
}

TEST("inspecting a model needs no session and reports the same as loading it") {
  ModelDescription d = scenario::boyDescription();
  Inspection good = inspectModel(files().boy.data(), files().boy.size(), d.bindings, d.anchors);
  CHECK(good.result.status == LoadStatus::Ok && good.result.warnings.empty());
  CHECK(good.anchors == std::vector<std::string>({"head", "face", "neck"}));
  CHECK(!good.materials.empty() && good.height > 0);

  Inspection missing = inspectModel(files().boy.data(), files().boy.size(), {{0, "Nobody", "Blink"}}, {{"tail", "Tail"}});
  CHECK(missing.result.status == LoadStatus::Ok && missing.result.warnings.size() == 2);
  CHECK(missing.anchors.empty());

  Inspection broken = inspectModel(files().boy.data(), 100, {}, {});
  CHECK(broken.result.status == LoadStatus::InvalidModel && !broken.result.message.empty());
}

TEST("an expression of the character's own stands next to the standard ones") {
  ModelDescription d = scenario::ballDescription();
  d.expressions = {"wonder", "pout"};
  d.bindings[3].face = kFaceCount;
  ModelData data;
  CHECK(loadModel(files().ball.data(), files().ball.size(), d.bindings, data, d.anchors).status == LoadStatus::Ok);
  CHECK(data.expressions == 0b10111u);
  CHECK(data.caps.face[2] && !data.caps.face[3]);

  Session session(1);
  session.setModel(data, d);
  CHECK(session.supportsExpression(kFaceCount) && session.supportsExpression(0));
  for (int unknown : {-1, 3, kFaceCount + 1, kMaxExpressions}) {
    CHECK(!session.supportsExpression(unknown) && !session.setExpression(unknown, 1.0f));
  }
  CHECK(session.setExpression(kFaceCount, 0.7f) && session.setExpression(0, 0.5f));
  session.setActivity(Activity::Working);
  for (int i = 0; i < 120; i++) session.tick(1.0f / 60);
  RenderSnapshot s = session.snapshot();
  CHECK(s.face[kFaceCount] == 0.7f && s.face[0] == 0.5f);

  std::vector<PrimitiveLook> looks{lookOf(data.primitives[0])};
  const View view = makeView({0, 0, 10, 10}, viewProjection(framing(s, 1), ClipDepth::MinusOneToOne), {{0, &looks, s.root, s.face}});
  for (int m = 0; m < kMaxMorphsPerPrimitive; m++) CHECK(view.opaque[0].weights[m] == s.face[looks[0].morphFace[m]]);

  CHECK(session.setExpression(kFaceCount, std::nullopt));
  CHECK(session.snapshot().face[kFaceCount] == 0.0f);
  session.setExpression(kFaceCount, 1.0f);
  session.setModel(data, d);
  CHECK(session.snapshot().face[kFaceCount] == 0.0f);
}

TEST("a snapshot keeps its colors when the session goes on") {
  Session session(1);
  ModelData boy, hat;
  const ModelDescription d = scenario::boyDescription();
  loadModel(files().boy.data(), files().boy.size(), d.bindings, boy, d.anchors);
  loadAccessory(files().hat.data(), files().hat.size(), hat);
  session.setModel(boy, d);
  AttachSpec spec{session.addAsset({"head"}, hat, false), "head"};
  spec.materials = {{0, glm::vec3(1, 0, 0), std::nullopt}};
  CHECK(session.attach(1, spec) == AttachStatus::Ok);
  const RenderSnapshot s = session.snapshot();
  session.setMaterials(1, {});
  session.detach(1);
  session.tick(1.0f);
  CHECK(s.items.size() == 1 && s.items[0].materials.size() == 1 && s.items[0].materials[0].color == glm::vec3(1, 0, 0));
  CHECK(session.assetMaterials(spec.asset) == nullptr);
}
