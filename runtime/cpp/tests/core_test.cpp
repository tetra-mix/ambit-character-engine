#include <functional>
#include <cmath>
#include <glm/gtc/quaternion.hpp>

#include "check.hpp"
#include "core/controller.hpp"
#include "core/frame.hpp"
#include "core/motions.hpp"

using namespace ace;

namespace {

constexpr float kStep = 1.0f / 120.0f;

Controller makeController(bool eyes = true) {
  Controller c(7);
  Capabilities caps;
  caps.face[0] = caps.face[1] = eyes;
  c.setModel(caps, MotionConfig{});
  return c;
}

void run(Controller& c, float seconds) {
  for (float t = 0; t < seconds - 1e-6f; t += kStep) c.update(kStep);
}

float degreesAbout(const glm::quat& q, int axis) {
  return glm::degrees(2.0f * std::atan2(axis == 0 ? q.x : axis == 1 ? q.y : q.z, q.w));
}
float yaw(const glm::quat& q) { return degreesAbout(q, 1); }
float pitch(const glm::quat& q) { return degreesAbout(q, 0); }
float roll(const glm::quat& q) { return degreesAbout(q, 2); }

std::string describe(const std::vector<Event>& events) {
  std::string s;
  for (const Event& e : events) {
    s += e.type == EventType::Start ? "start:" : (e.reason == EndReason::Finished ? "end:" : "cancel:");
    s += std::to_string(int(e.motion)) + " ";
  }
  return s;
}

MotionSample at(Motion m, float t, float intensity = 1.0f, bool mirror = false) {
  return sampleMotion(m, t, intensity, mirror, MotionConfig{});
}

}

TEST("body motions reach their extremes and return to neutral") {
  CHECK_NEAR(yaw(at(Motion::LookAround, 0.5f).body.rotate), 22, 1e-3);
  CHECK_NEAR(yaw(at(Motion::LookAround, 1.5f).body.rotate), -22, 1e-3);
  CHECK_NEAR(yaw(at(Motion::LookAround, 0.5f, 1, true).body.rotate), -22, 1e-3);
  CHECK_NEAR(yaw(at(Motion::LookAround, 2.4f).body.rotate), 0, 1e-3);
  CHECK_NEAR(roll(at(Motion::CuriousTilt, 0.6f).body.rotate), 16, 1e-3);
  CHECK_NEAR(roll(at(Motion::CuriousTilt, 1.4f).body.rotate), 0, 1e-3);
  CHECK_NEAR(pitch(at(Motion::SlowNod, 0.6f).body.rotate), 12, 1e-3);
  CHECK_NEAR(pitch(at(Motion::SlowNod, 1.3f).body.rotate), 0, 1e-3);
  CHECK_NEAR(yaw(at(Motion::TurnToProfile, 1.0f).body.rotate), 90, 1e-3);
  CHECK_NEAR(yaw(at(Motion::TurnToProfile, 2.0f).body.rotate), 0, 1e-3);
  CHECK_NEAR(at(Motion::SquishAndStretch, 0.25f).body.scaleY, 0.85, 1e-5);
  CHECK_NEAR(at(Motion::SquishAndStretch, 0.5f).body.scaleY, 1.1, 1e-5);
  CHECK_NEAR(at(Motion::SquishAndStretch, 0.75f).body.scaleY, 1.0, 1e-5);
  CHECK_NEAR(at(Motion::LittleShiver, 0.0f).body.translate.x, 0, 1e-6);
  CHECK_NEAR(at(Motion::LittleShiver, 0.45f).body.translate.x, 0, 1e-6);
  CHECK_NEAR(roll(at(Motion::LittleShiver, 0.45f).body.rotate), 0, 1e-4);
}

TEST("LittleHop peaks at the configured jump height and lands without leftover deformation") {
  MotionConfig config;
  config.jumpHeight = 0.2f;
  CHECK_NEAR(sampleMotion(Motion::LittleHop, 0.45f, 1, false, config).body.translate.y, 0.2, 1e-5);
  CHECK_NEAR(sampleMotion(Motion::LittleHop, 0.18f, 1, false, config).body.scaleY, 0.9, 1e-5);
  MotionSample end = sampleMotion(Motion::LittleHop, 0.86f, 1, false, config);
  CHECK_NEAR(end.body.translate.y, 0, 1e-6);
  CHECK_NEAR(end.body.scaleY, 1, 1e-6);
}

TEST("eye motions close the intended eyes") {
  CHECK_NEAR(at(Motion::Wink, 0.275f).face[0], 1, 1e-5);
  CHECK_NEAR(at(Motion::Wink, 0.275f).face[1], 0, 1e-6);
  CHECK_NEAR(at(Motion::Wink, 0.275f, 0.5f).face[0], 0.5, 1e-5);
  CHECK_NEAR(at(Motion::DoubleBlink, 0.145f).face[1], 1, 1e-5);
  CHECK_NEAR(at(Motion::DoubleBlink, 0.29f).face[0], 0, 1e-5);
  CHECK_NEAR(at(Motion::DoubleBlink, 0.435f).face[0], 1, 1e-5);
  CHECK_NEAR(at(Motion::EyesClosed, 0.5f).face[0], 1, 1e-6);
  CHECK_NEAR(at(Motion::EyesClosed, 1.1f).face[1], 0, 1e-6);
}

TEST("play reports start once and end once") {
  Controller c = makeController();
  CHECK(c.play(Motion::Wink, 1, 1) == PlayResult::Started);
  run(c, 0.275f);
  CHECK_NEAR(c.pose().face[0], 1, 0.01);
  CHECK_NEAR(c.pose().face[1], 0, 1e-6);
  run(c, 0.3f);
  CHECK(describe(c.takeEvents()) == "start:4 end:4 ");
}

TEST("speed shortens a motion") {
  Controller c = makeController();
  c.play(Motion::TurnToProfile, 2, 1);
  run(c, 1.05f);
  CHECK(describe(c.takeEvents()) == "start:11 end:11 ");
}

TEST("an interrupt on the same channel cancels before the new start and keeps the pose continuous") {
  Controller c = makeController();
  c.play(Motion::LookAround, 1, 1);
  run(c, 0.5f);
  float before = yaw(c.pose().rotate);
  CHECK(c.play(Motion::SlowNod, 1, 1) == PlayResult::Started);
  CHECK_NEAR(yaw(c.pose().rotate), before, 1e-3);
  CHECK(describe(c.takeEvents()) == "start:5 cancel:5 start:7 ");
  run(c, 0.2f);
  CHECK_NEAR(yaw(c.pose().rotate), 0, 1e-3);
}

TEST("expression locks block eye motions and show immediately") {
  Controller c = makeController();
  CHECK(c.setExpression(0, 0.5f));
  CHECK_NEAR(c.pose().face[0], 0.5, 1e-6);
  CHECK(c.play(Motion::Wink, 1, 1) == PlayResult::Blocked);
  CHECK(c.play(Motion::DoubleBlink, 1, 1) == PlayResult::Blocked);
  CHECK(c.play(Motion::LookAround, 1, 1) == PlayResult::Started);
  CHECK(c.setExpression(0, std::nullopt));
  run(c, 0.05f);
  CHECK_NEAR(c.pose().face[0], 0, 1e-6);
  CHECK(c.play(Motion::DoubleBlink, 1, 1) == PlayResult::Started);
}

TEST("locking an eye cancels an eye motion that uses it") {
  Controller c = makeController();
  c.play(Motion::DoubleBlink, 1, 1);
  c.setExpression(1, 1.0f);
  CHECK(describe(c.takeEvents()) == "start:2 cancel:2 ");
}

TEST("a model without eyes plays body motions only") {
  Controller c = makeController(false);
  CHECK(c.play(Motion::Wink, 1, 1) == PlayResult::Unsupported);
  CHECK(c.play(Motion::DoubleBlink, 1, 1) == PlayResult::Unsupported);
  CHECK(c.play(Motion::EyesClosed, 1, 1) == PlayResult::Unsupported);
  CHECK(!c.setExpression(0, 1.0f));
  CHECK(c.play(Motion::LookAround, 1, 1) == PlayResult::Started);
  int supported = 0;
  for (int m = 0; m < kMotionCount; m++) supported += c.supports(Motion(m));
  CHECK(supported == 48);
}

TEST("Thinking then Wink then Ready overlaps as designed") {
  Controller c = makeController();
  c.setActivity(Activity::Thinking);
  run(c, 0.5f);
  CHECK_NEAR(roll(c.pose().rotate), 16, 0.5);
  CHECK(c.play(Motion::Wink, 1, 1) == PlayResult::Started);
  run(c, 0.1f);
  CHECK_NEAR(roll(c.pose().rotate), 16, 0.5);
  c.setActivity(Activity::Ready);
  run(c, 0.175f);
  CHECK_NEAR(c.pose().face[0], 1, 0.05);
  run(c, 0.275f);
  CHECK(c.pose().translate.y > 0.12f);
  CHECK_NEAR(roll(c.pose().rotate), 0, 1e-3);
  run(c, 1.0f);
  CHECK(describe(c.takeEvents()) == "start:4 end:4 ");
}

TEST("Ready repeated does not hop again") {
  Controller c = makeController();
  c.setActivity(Activity::Ready);
  run(c, 1.0f);
  c.setActivity(Activity::Ready);
  float highest = 0;
  for (int i = 0; i < 120; i++) {
    c.update(kStep);
    highest = std::max(highest, c.pose().translate.y);
  }
  CHECK(highest < 0.02f);
}

TEST("an explicit body motion suppresses the Ready hop and is not cancelled") {
  Controller c = makeController();
  c.play(Motion::SlowNod, 1, 1);
  c.setActivity(Activity::Ready);
  float highest = 0;
  for (int i = 0; i < 160; i++) {
    c.update(kStep);
    highest = std::max(highest, c.pose().translate.y);
  }
  CHECK(highest < 0.02f);
  CHECK(describe(c.takeEvents()) == "start:7 end:7 ");
}

TEST("switching to Throttled does not make the pose jump") {
  Controller c = makeController();
  run(c, 1.3f);
  Pose a = c.pose();
  c.setActivity(Activity::Throttled);
  c.update(kStep);
  Pose b = c.pose();
  CHECK_NEAR(a.scaleY, b.scaleY, 1e-3);
  CHECK_NEAR(a.translate.y, b.translate.y, 1e-3);
  run(c, 0.6f);
  CHECK_NEAR(c.pose().translate.y, 0, 1e-6);
}

TEST("Paused dozes with drooping eyes and still accepts play") {
  Controller c = makeController();
  c.setActivity(Activity::Paused);
  run(c, 0.3f);
  CHECK(c.pose().face[0] > 0.95f);
  run(c, 2.5f);
  CHECK_NEAR(c.pose().face[0], 0.85, 0.01);
  CHECK(pitch(c.pose().rotate) > 9);
  CHECK(c.play(Motion::Wink, 1, 1) == PlayResult::Started);
  c.setActivity(Activity::Working);
  run(c, 1.0f);
  CHECK_NEAR(c.pose().face[1], 0, 0.01);
}

TEST("halting stops time but setActivity still takes effect on resume") {
  Controller c = makeController();
  c.setHalted(true);
  CHECK(c.play(Motion::Wink, 1, 1) == PlayResult::Blocked);
  c.setActivity(Activity::Ready);
  run(c, 1.0f);
  CHECK_NEAR(c.pose().translate.y, 0, 1e-6);
  c.setHalted(false);
  run(c, 0.45f);
  CHECK(c.pose().translate.y > 0.12f);
}

TEST("stop cancels everything and shows the neutral pose") {
  Controller c = makeController();
  c.setActivity(Activity::Thinking);
  c.play(Motion::Wink, 1, 1);
  c.setExpression(1, 1.0f);
  run(c, 0.7f);
  c.takeEvents();
  c.play(Motion::TurnToProfile, 1, 1);
  run(c, 0.5f);
  c.stop();
  CHECK(describe(c.takeEvents()) == "start:11 cancel:11 ");
  CHECK(c.activity() == Activity::None);
  Pose p = c.pose();
  CHECK_NEAR(yaw(p.rotate), 0, 1e-6);
  CHECK_NEAR(roll(p.rotate), 0, 1e-6);
  CHECK_NEAR(p.scaleY, 1, 1e-6);
  CHECK_NEAR(p.translate.y, 0, 1e-6);
  CHECK_NEAR(p.face[1], 0, 1e-6);
}

TEST("swapping the model cancels motions but keeps the activity") {
  Controller c = makeController();
  c.setActivity(Activity::Working);
  c.play(Motion::Wink, 1, 1);
  c.setModel(Capabilities{}, MotionConfig{});
  CHECK(describe(c.takeEvents()) == "start:4 cancel:4 ");
  CHECK(c.activity() == Activity::Working);
  run(c, 1.0f);
  CHECK_NEAR(pitch(c.pose().rotate), 0, 1e-6);
  CHECK(c.play(Motion::Wink, 1, 1) == PlayResult::Unsupported);
}

TEST("reduced motion keeps explicit play but drops the hop and float") {
  Controller c = makeController();
  c.setReducedMotion(true);
  c.setActivity(Activity::Ready);
  run(c, 1.0f);
  CHECK_NEAR(c.pose().translate.y, 0, 1e-6);
  c.play(Motion::LittleHop, 1, 1);
  run(c, 0.45f);
  CHECK(c.pose().translate.y > 0.12f);
}

TEST("Searching starts to the left and then looks both ways") {
  Controller c = makeController();
  c.setActivity(Activity::Searching);
  run(c, 0.5f);
  CHECK(yaw(c.pose().rotate) > 20);
  float lowest = 0, highest = 0;
  for (int i = 0; i < 120 * 20; i++) {
    c.update(kStep);
    lowest = std::min(lowest, yaw(c.pose().rotate));
    highest = std::max(highest, yaw(c.pose().rotate));
  }
  CHECK(lowest < -9);
  CHECK(highest > 9);
}

TEST("recurring gestures wait for the interval after the previous gesture ends") {
  Controller c = makeController();
  c.setActivity(Activity::Working);
  run(c, 1.3f);
  float next = -1;
  for (float t = 1.3f; t < 12 && next < 0; t += kStep) {
    c.update(kStep);
    if (std::fabs(pitch(c.pose().rotate)) > 1) next = t;
  }
  CHECK(next > 1.2f + 4.0f);
  CHECK(next < 1.2f + 8.0f + 0.5f);
}

TEST("activity gestures vary instead of repeating one motion") {
  Controller c = makeController();
  c.setActivity(Activity::Thinking);
  bool sawYaw = false, sawPitchUp = false, sawSquint = false;
  for (int i = 0; i < 120 * 180; i++) {
    c.update(kStep);
    Pose p = c.pose();
    sawYaw |= std::fabs(yaw(p.rotate)) > 15;
    sawPitchUp |= pitch(p.rotate) < -12;
    sawSquint |= p.face[0] > 0.4f && p.face[0] < 0.5f && std::fabs(roll(p.rotate)) > 8;
  }
  CHECK(sawYaw);
  CHECK(sawPitchUp);
  CHECK(sawSquint);
}

TEST("auto blink closes both eyes and waits while an eye is locked") {
  Controller c = makeController();
  float closed = 0;
  for (int i = 0; i < 120 * 8; i++) {
    c.update(kStep);
    if (c.pose().face[0] > 0.9f && c.pose().face[1] > 0.9f) closed++;
  }
  CHECK(closed > 0);
  c.setActivity(Activity::Working);
  c.setExpression(0, 0.0f);
  float right = 0;
  for (int i = 0; i < 120 * 10; i++) {
    c.update(kStep);
    right = std::max(right, c.pose().face[1]);
  }
  CHECK_NEAR(right, 0, 1e-6);
}

TEST("the root matrix squashes from the bottom and lifts by the jump height") {
  Frame f;
  f.center = {0, 1, 0};
  f.minY = 0;
  f.height = 2;
  f.radius = 1.2f;
  Pose neutral;
  glm::vec4 top = rootMatrix(neutral, f) * glm::vec4(0, 2, 0, 1);
  CHECK_NEAR(top.y, 0.5, 1e-6);
  Pose squash;
  squash.scaleY = 0.81f;
  glm::vec4 bottom = rootMatrix(squash, f) * glm::vec4(0, 0, 0, 1);
  glm::vec4 side = rootMatrix(squash, f) * glm::vec4(1, 0, 0, 1);
  CHECK_NEAR(bottom.y, -0.5, 1e-6);
  CHECK_NEAR(side.x, 0.5 / 0.9, 1e-5);
  Pose hop;
  hop.translate.y = 0.15f;
  CHECK_NEAR((rootMatrix(hop, f) * glm::vec4(0, 2, 0, 1)).y, 0.65, 1e-6);
  Ortho o = framing(f, 0.15f, 1.0f);
  CHECK_NEAR(o.top - o.bottom, o.right - o.left, 1e-5);
  CHECK(o.top >= 1.1f * 0.6f + 0.15f - 1e-5f);
  CHECK(o.left <= -0.66f + 1e-5f);
}

TEST("every activity starts its own entry") {
  struct Expect {
    Activity activity;
    float at;
    std::function<bool(const Pose&)> ok;
  };
  auto still = [](const Pose& p) { return std::fabs(yaw(p.rotate)) + std::fabs(pitch(p.rotate)) + std::fabs(roll(p.rotate)) < 1e-4f; };
  const std::vector<Expect> table = {
      {Activity::None, 0.6f, still},
      {Activity::Working, 0.15f, [](const Pose& p) { return pitch(p.rotate) > 5; }},
      {Activity::Searching, 0.6f, [](const Pose& p) { return yaw(p.rotate) > 20; }},
      {Activity::Creating, 0.25f, [](const Pose& p) { return p.scaleY < 0.9f; }},
      {Activity::Payment, 1.0f, [](const Pose& p) { return pitch(p.rotate) > 25; }},
      {Activity::Thinking, 0.6f, [](const Pose& p) { return roll(p.rotate) > 15; }},
      {Activity::NeedsInput, 1.0f, [](const Pose& p) { return p.grow > 1.07f; }},
      {Activity::Ready, 0.45f, [](const Pose& p) { return p.translate.y > 0.12f; }},
      {Activity::Paused, 0.3f, [](const Pose& p) { return p.face[0] > 0.95f; }},
      {Activity::Error, 0.03f, [](const Pose& p) { return std::fabs(p.translate.x) > 0.01f; }},
      {Activity::Throttled, 0.25f, [](const Pose& p) { return pitch(p.rotate) > 7; }},
  };
  for (const Expect& e : table) {
    Controller c = makeController();
    c.setActivity(e.activity);
    run(c, e.at);
    if (!e.ok(c.pose())) check::fail(__FILE__, __LINE__, "entry of activity " + std::to_string(int(e.activity)));
  }
}

TEST("stop after a frozen blend still shows the neutral pose") {
  Controller c = makeController();
  c.setActivity(Activity::Thinking);
  run(c, 0.6f);
  c.setActivity(Activity::Paused);
  CHECK(roll(c.pose().rotate) > 15);
  c.stop();
  c.setHalted(true);
  CHECK_NEAR(roll(c.pose().rotate), 0, 1e-5);
}

TEST("base motion intensity changes smoothly and is reset by stop") {
  Controller c = makeController();
  run(c, 1.2f);
  float before = c.pose().translate.y;
  CHECK(before > 0.014f);
  c.play(Motion::Float, 1, 0);
  c.update(kStep);
  CHECK_NEAR(c.pose().translate.y, before, 1e-3);
  run(c, 1.0f);
  CHECK_NEAR(c.pose().translate.y, 0, 1e-6);
  c.stop();
  run(c, 1.2f);
  CHECK(c.pose().translate.y > 0.014f);
}

TEST("activity gestures skip motions the model cannot play") {
  Controller c(7);
  Capabilities left;
  left.face[0] = true;
  c.setModel(left, MotionConfig{});
  c.setActivity(Activity::NeedsInput);
  float closed = 0;
  for (int i = 0; i < 120 * 12; i++) {
    c.update(kStep);
    closed = std::max(closed, c.pose().face[0]);
  }
  CHECK_NEAR(closed, 0, 1e-6);
}

TEST("framing leaves room for the tallest stretch even without a jump") {
  Frame f;
  f.center = {0, 0, 0};
  f.minY = -0.5f;
  f.height = 1;
  f.radius = 0.5f;
  Ortho o = framing(f, 0.0f, 1.0f);
  Pose tallest;
  tallest.scaleY = 1.1f * (1.0f + kBreatheStretch);
  CHECK((rootMatrix(tallest, f) * glm::vec4(0, 0.5f, 0, 1)).y <= o.top);
}

TEST("every motion ends neutral and stays inside the frame") {
  Frame f;
  f.center = {0, 0, 0};
  f.minY = -0.5f;
  f.height = 1;
  f.radius = 0.5f;
  for (float jump : {0.0f, 0.3f}) {
    MotionConfig config;
    config.jumpHeight = jump;
    config.tiltDegrees = 30;
    for (float aspect : {1.0f, 0.5f}) {
      Ortho o = framing(f, jump, aspect);
      for (int m = 0; m < kMotionCount; m++) {
        Motion motion = Motion(m);
        float d = motionDef(motion).duration;
        for (float intensity : {1.0f, 0.5f}) {
          for (bool mirror : {false, true}) {
            MotionSample end = sampleMotion(motion, d, intensity, mirror, config);
            float angle = glm::degrees(glm::angle(end.body.rotate));
            bool neutral = (angle < 1e-3f || angle > 360 - 1e-3f) && glm::length(end.body.translate) < 1e-5f &&
                           std::fabs(end.body.scaleY - 1) < 1e-5f && std::fabs(end.body.grow - 1) < 1e-5f;
            for (float w : end.face) neutral = neutral && w < 1e-5f;
            if (!neutral) check::fail(__FILE__, __LINE__, "motion " + std::to_string(m) + " does not end neutral");
          }
        }
        for (float t = 0; t <= d; t += 0.01f) {
          for (bool mirror : {false, true}) {
            MotionSample s = sampleMotion(motion, t, 1, mirror, config);
            Pose p;
            p.translate = s.body.translate + glm::vec3(0, kFloatHeight, 0);
            p.rotate = s.body.rotate;
            p.scaleY = s.body.scaleY * (1 + kBreatheStretch);
            p.grow = s.body.grow;
            glm::mat4 root = rootMatrix(p, f);
            for (glm::vec3 v : {glm::vec3(0, 0.5f, 0), glm::vec3(0.5f, 0, 0), glm::vec3(-0.5f, 0, 0),
                                glm::vec3(0, -0.5f, 0), glm::vec3(0, 0, 0.5f), glm::vec3(0, 0, -0.5f),
                                glm::vec3(0.35f, 0.35f, 0), glm::vec3(-0.35f, 0.35f, 0), glm::vec3(0, 0.35f, 0.35f),
                                glm::vec3(0, -0.35f, -0.35f)}) {
              glm::vec4 w = root * glm::vec4(v, 1);
              if (w.y > o.top || w.y < o.bottom || w.x > o.right || w.x < o.left) {
                check::fail(__FILE__, __LINE__, "motion " + std::to_string(m) + " leaves the frame at t=" + std::to_string(t));
                t = d + 1;
                break;
              }
            }
          }
        }
      }
    }
  }
}
