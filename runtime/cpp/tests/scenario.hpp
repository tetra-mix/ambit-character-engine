#pragma once

#include <algorithm>
#include <fstream>
#include <iterator>
#include <utility>
#include <string>
#include <vector>

#include "session/session.hpp"

/**
 * One minute with a character that uses everything the session does. The same script drives the session, the reference it
 * was taken out of, and the builds that are compared with each other.
 */
namespace scenario {

using namespace ace;

inline std::vector<uint8_t> readFile(const std::string& path) {
  std::ifstream f(path, std::ios::binary);
  return {std::istreambuf_iterator<char>(f), {}};
}

inline ModelDescription boyDescription() {
  ModelDescription d;
  d.bindings = {{0, "Eye.L", "Blink"}, {0, "Glint.L", "Blink"}, {1, "Eye.R", "Blink"}, {1, "Glint.R", "Blink"}};
  d.anchors = {{"head", "Head", {0.0f, 449.4311f, 9.3837f}},
               {"face", "Head", {0.0f, -175.9449f, 487.4598f}},
               {"neck", "Head", {0.0f, -481.5333f, 88.8985f}}};
  d.fit.measurements = {{"eyeDistance", 0.372725f}, {"headWidth", 1.175094f}};
  d.fit.overrides = {{"hat", {{0, 0, 0}, {1, 0, 0, 0}, {0.78f, 0.78f, 0.78f}}}};
  return d;
}

/** Four expressions, but no neck and no measurements. */
inline ModelDescription ballDescription() {
  ModelDescription d;
  d.bindings = {{0, "Ball", "Blink.L"}, {1, "Ball", "Blink.R"}, {2, "Ball", "BrowUp.L"}, {3, "Ball", "BrowUp.R"}};
  d.anchors = {{"head", "", {0, 1, 0}}, {"face", "", {0, 0.6f, 0.45f}}};
  d.config = {0.25f, 10.0f};
  return d;
}

struct Files {
  std::vector<uint8_t> boy, ball, hat, glasses, headphones;

  explicit Files(const std::string& root)
      : boy(readFile(root + "/3Dmodels/boy/model.glb")),
        ball(readFile(root + "/runtime/test/fixtures/face-sphere.glb")),
        hat(readFile(root + "/3Dmodels/accessories/hat/model.glb")),
        glasses(readFile(root + "/3Dmodels/accessories/glasses/model.glb")),
        headphones(readFile(root + "/3Dmodels/accessories/headphones/model.glb")) {}
};

/** What can be seen from outside after one frame. */
struct Frame {
  /** The root matrix, the four expressions, the extent, the jump height, and then a matrix for each attachment. */
  std::vector<float> values;
  std::vector<int> assets;
  std::vector<int> events;
  std::vector<int> released;
};

inline void append(std::vector<float>& out, const glm::mat4& m) {
  for (int c = 0; c < 4; c++) {
    for (int r = 0; r < 4; r++) out.push_back(m[c][r]);
  }
}

template <class Host>
std::vector<Frame> run(Host& host, std::vector<int>& released, const Files& files) {
  constexpr int kFrames = 3600;
  auto load = [&](const std::vector<uint8_t>& bytes, size_t size, ModelDescription description) {
    ModelData data;
    if (loadModel(bytes.data(), size, description.bindings, data, description.anchors).status != LoadStatus::Ok) return false;
    host.setModel(data, std::move(description));
    return true;
  };
  auto asset = [&](const std::vector<uint8_t>& bytes, AssetDefaults defaults) {
    ModelData data;
    loadAccessory(bytes.data(), bytes.size(), data);
    return host.addAsset(std::move(defaults), data, true);
  };
  auto spec = [](int handle, const char* anchor, const char* slot, Transition transition) {
    AttachSpec s;
    s.asset = handle;
    s.anchor = anchor;
    s.slot = slot;
    s.transition = transition;
    return s;
  };

  load(files.boy, files.boy.size(), boyDescription());
  const int hat = asset(files.hat, {"head", {}, FollowMode::Rigid, "hat", Fit{"headWidth", 800, 968.946f}});
  const int glasses =
      asset(files.glasses, {"face", {{0, 0, 10}}, FollowMode::Rigid, "glasses", Fit{"eyeDistance", 342, 968.946f}});
  const int headphones = asset(files.headphones, {"head", {}, FollowMode::Rigid, "headphones", {}});

  std::vector<Frame> trace;
  trace.reserve(kFrames);
  for (int i = 0; i < kFrames; i++) {
    if (i % 300 == 0) host.setActivity(Activity((i / 300 + 1) % kActivityCount));
    if (i % 60 == 30) {
      const int k = i / 60;
      host.play(Motion(k % kMotionCount), 0.5f + 0.25f * float(k % 7), 0.4f + 0.2f * float(k % 4));
    }
    switch (i) {
      case 120: {
        AttachSpec s = spec(hat, "head", "headwear", Transition::Pop);
        s.dynamics = Dynamics{2.0f, 0.3f, 0.2f, 45.0f};
        host.attach(1, s);
        break;
      }
      case 400: {
        AttachSpec s = spec(glasses, "face", "eyewear", Transition::Scale);
        s.follow = FollowMode::Deform;
        s.materials = {{0, glm::vec3(0, 1, 0), 0.5f}};
        host.attach(2, s);
        break;
      }
      case 620: host.setTransform(2, glm::vec3(0, 20, 0), glm::angleAxis(0.2f, glm::vec3(0, 0, 1)), std::nullopt); break;
      case 700: host.setVisible(1, false); break;
      case 760: host.setVisible(1, true); break;
      case 800: {
        BehaviorDefinition d = defaultBehavior(Activity::Payment);
        SlotAsset s;
        s.slot = "headwear";
        s.asset = headphones;
        s.anchor = "head";
        d.accessories = {s};
        host.setBehavior(Activity::Payment, std::move(d));
        break;
      }
      case 1000: host.setPointer(25, -10); break;
      case 1100: host.interact(Group{GroupMode::Sequence, true, {{Motion::CuriousTilt}, {Motion::LittleHop, 1.5f, 0.8f}}}); break;
      case 1250: host.setProfile({1.4f, 0.7f, 2.0f, 1.5f}); break;
      case 1400: host.setHalted(true); break;
      case 1410: host.detach(2); break;
      case 1430: host.setHalted(false); break;
      case 1500: host.attach(3, spec(glasses, "face", "eyewear", Transition::Pop)); break;
      case 1700: host.setReducedMotion(true); break;
      case 1900: host.setReducedMotion(false); break;
      case 2000: host.setExpression(0, 0.75f); break;
      case 2100: host.setExpression(0, std::nullopt); break;
      case 2200: load(files.boy, files.boy.size() / 2, boyDescription()); break;
      case 2300: load(files.ball, files.ball.size(), ballDescription()); break;
      case 2700: load(files.boy, files.boy.size(), boyDescription()); break;
      case 2900: host.stop(); break;
      case 3000:
        host.holdAsset(glasses, false);
        host.attach(4, spec(headphones, "neck", "", Transition::Instant));
        break;
      case 3010: host.detach(3); break;
      case 3100: host.resetBehavior(Activity::Payment); break;
      case 3150:
        host.holdAsset(headphones, false);
        host.detach(4);
        break;
      case 3300:
        host.holdAsset(hat, false);
        host.detach(1);
        host.dropLeaving(hat);
        break;
      default: break;
    }
    host.tick(i % 97 == 0 ? 0.1f : i % 13 == 0 ? 1.0f / 30.0f : 1.0f / 60.0f);

    const RenderSnapshot s = host.snapshot();
    Frame f;
    append(f.values, s.root);
    f.values.insert(f.values.end(), std::begin(s.face), std::begin(s.face) + kFaceCount);
    f.values.insert(f.values.end(), {s.extent.radius, s.extent.top, s.jumpHeight});
    for (const RenderItem& item : s.items) {
      f.assets.push_back(item.asset);
      append(f.values, item.matrix);
    }
    for (const Event& e : host.takeEvents()) {
      f.events.insert(f.events.end(), {int(e.type), int(e.motion), int(e.reason)});
    }
    f.released = std::exchange(released, {});
    trace.push_back(std::move(f));
  }
  return trace;
}

}
