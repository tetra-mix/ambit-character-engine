#include <cmath>
#include <glm/gtc/matrix_transform.hpp>

#include "attachment/attachment.hpp"
#include "check.hpp"
#include "core/behavior.hpp"
#include "core/controller.hpp"
#include "core/frame.hpp"
#include "core/motions.hpp"

using namespace ace;

namespace {

constexpr float kDt = 1.0f / 120.0f;

Controller withFaces(bool eyes, bool left, bool right) {
  Controller c(5);
  Capabilities caps;
  caps.face[0] = caps.face[1] = eyes;
  caps.face[2] = left;
  caps.face[3] = right;
  c.setModel(caps, MotionConfig{});
  return c;
}

void run(Controller& c, float seconds) {
  for (float t = 0; t < seconds - 1e-6f; t += kDt) c.update(kDt);
}

float angleAbout(const glm::quat& q, int axis) {
  return glm::degrees(2.0f * std::atan2(axis == 0 ? q.x : axis == 1 ? q.y : q.z, q.w));
}
float yaw(const glm::quat& q) { return angleAbout(q, 1); }
float pitch(const glm::quat& q) { return angleAbout(q, 0); }

Group group(std::initializer_list<Motion> motions, GroupMode mode = GroupMode::Sequence) {
  Group g;
  g.mode = mode;
  for (Motion m : motions) g.actions.push_back({m});
  return g;
}

BehaviorDefinition steadyIdle(Motion motion, float seconds) {
  BehaviorDefinition d;
  d.idle = Idle{Selection::Random, MirrorMode::None, false, seconds, seconds, {{motion}}};
  return d;
}

float firstStart(Controller& c, float limit) {
  uint32_t before = c.activityStarts();
  for (float t = 0; t < limit; t += kDt) {
    c.update(kDt);
    if (c.activityStarts() != before) return t + kDt;
  }
  return -1;
}

int countBlinks(Controller& c, float seconds) {
  int blinks = 0;
  bool closed = false;
  for (float t = 0; t < seconds; t += kDt) {
    c.update(kDt);
    bool now = c.pose().face[0] > 0.5f;
    if (now && !closed) blinks++;
    closed = now;
  }
  return blinks;
}

}

TEST("RaiseABrow needs a brow, prefers the left one and falls back to the right") {
  Controller eyesOnly = withFaces(true, false, false);
  CHECK(eyesOnly.play(Motion::RaiseABrow, 1, 1) == PlayResult::Unsupported);
  CHECK(!eyesOnly.supports(Motion::RaiseABrow));

  Controller both = withFaces(false, true, true);
  CHECK(both.play(Motion::RaiseABrow, 1, 1) == PlayResult::Started);
  run(both, 0.5f);
  CHECK_NEAR(both.pose().face[2], 0.8, 1e-4);
  CHECK_NEAR(both.pose().face[3], 0, 1e-6);

  Controller right = withFaces(false, false, true);
  CHECK(right.play(Motion::RaiseABrow, 1, 1) == PlayResult::Started);
  run(right, 0.5f);
  CHECK_NEAR(right.pose().face[3], 0.8, 1e-4);
  run(right, 0.75f);
  CHECK_NEAR(right.pose().face[3], 0, 1e-6);
}

TEST("brows lock like eyes and are not closed by the posture") {
  Controller c = withFaces(true, true, true);
  c.setActivity(Activity::Paused);
  run(c, 2.0f);
  CHECK(c.pose().face[0] > 0.8f);
  CHECK_NEAR(c.pose().face[2], 0, 1e-6);
  CHECK(c.setExpression(2, 0.6f));
  CHECK_NEAR(c.pose().face[2], 0.6, 1e-6);
  CHECK(c.play(Motion::RaiseABrow, 1, 1) == PlayResult::Blocked);
  c.setExpression(2, std::nullopt);
  run(c, 0.05f);
  CHECK_NEAR(c.pose().face[2], 0, 1e-6);
}

TEST("the profile scales speed and intensity when a motion starts and not afterwards") {
  Controller c = withFaces(true, false, false);
  c.setProfile({2.0f, 1.0f, 1.0f, 1.0f});
  c.play(Motion::SlowNod, 1, 1);
  run(c, 0.66f);
  CHECK(c.takeEvents().size() == 2);

  c.setProfile({1.0f, 0.5f, 1.0f, 1.0f});
  c.play(Motion::SlowNod, 1, 1);
  run(c, 0.6f);
  CHECK_NEAR(pitch(c.pose().rotate), 6, 0.05);

  c.play(Motion::SlowNod, 1, 1);
  run(c, 0.2f);
  c.setProfile({1.0f, 1.0f, 1.0f, 1.0f});
  run(c, 0.4f);
  CHECK_NEAR(pitch(c.pose().rotate), 6, 0.05);

  c.setProfile({1.0f, 1.5f, 1.0f, 1.0f});
  c.play(Motion::SlowNod, 1, 0.6f);
  run(c, 0.6f);
  CHECK_NEAR(pitch(c.pose().rotate), 10.8, 0.05);
  c.play(Motion::SlowNod, 1, 1);
  run(c, 0.6f);
  CHECK_NEAR(pitch(c.pose().rotate), 12, 0.05);
}

TEST("idle frequency divides the interval and converts a wait already counting") {
  Controller c = withFaces(true, false, false);
  c.setBehavior(Activity::Working, steadyIdle(Motion::ChinDip, 1.0f));
  c.setActivity(Activity::Working);
  CHECK_NEAR(firstStart(c, 3), 1.0, 2 * kDt);

  Controller fast = withFaces(true, false, false);
  fast.setProfile({1, 1, 2, 1});
  fast.setBehavior(Activity::Working, steadyIdle(Motion::ChinDip, 1.0f));
  fast.setActivity(Activity::Working);
  CHECK_NEAR(firstStart(fast, 3), 0.5, 2 * kDt);

  Controller mid = withFaces(true, false, false);
  mid.setBehavior(Activity::Working, steadyIdle(Motion::ChinDip, 1.0f));
  mid.setActivity(Activity::Working);
  run(mid, 0.25f);
  mid.setProfile({1, 1, 2, 1});
  CHECK_NEAR(firstStart(mid, 3), 0.375, 2 * kDt);
}

TEST("blink frequency multiplies how often the eyes blink by themselves") {
  Controller normal = withFaces(true, false, false);
  Controller often = withFaces(true, false, false);
  often.setProfile({1, 1, 1, 4});
  int a = countBlinks(normal, 120);
  int b = countBlinks(often, 120);
  CHECK(a >= 18 && a <= 30);
  CHECK(b >= 5 * a / 2 && b <= 4 * a);
}

TEST("the breathing tempo follows the profile without a jump") {
  Controller c = withFaces(true, false, false);
  run(c, 1.0f);
  c.setProfile({2, 1, 1, 1});
  float last = c.pose().scaleY, largest = 0;
  for (int i = 0; i < 120; i++) {
    c.update(kDt);
    largest = std::max(largest, std::fabs(c.pose().scaleY - last));
    last = c.pose().scaleY;
  }
  CHECK(largest < 3e-4f);
}

TEST("an interaction takes the body from the behavior and yields to play") {
  Controller c = withFaces(true, false, false);
  c.setBehavior(Activity::Working, steadyIdle(Motion::ChinDip, 0.1f));
  c.setActivity(Activity::Working);
  run(c, 0.2f);
  CHECK(c.interact(group({Motion::SlowNod})));
  run(c, 0.6f);
  CHECK_NEAR(pitch(c.pose().rotate), 12, 0.2);
  CHECK(c.activity() == Activity::Working);
  CHECK(c.play(Motion::LookAround, 1, 1) == PlayResult::Started);
  CHECK(!c.interact(group({Motion::CuriousTilt})));
  CHECK(c.interact(group({Motion::Wink})));
}

TEST("a sequence of reactions runs in order and a new interaction replaces it") {
  Controller c = withFaces(true, false, false);
  c.setActivity(Activity::Paused);
  c.setBehavior(Activity::Paused, BehaviorDefinition{});
  CHECK(c.interact(group({Motion::ChinDip, Motion::LookAround})));
  run(c, 0.7f + 0.5f);
  CHECK_NEAR(yaw(c.pose().rotate), 22, 0.5);

  CHECK(c.interact(group({Motion::ChinDip, Motion::LookAround})));
  run(c, 0.2f);
  CHECK(c.interact(group({Motion::Wink})));
  float largest = 0;
  for (float t = 0; t < 3; t += kDt) {
    c.update(kDt);
    largest = std::max(largest, std::fabs(yaw(c.pose().rotate)));
  }
  CHECK(largest < 1e-3f);
  CHECK(!c.interact(std::nullopt));
}

TEST("following the pointer eases in, yields to play and stops under reduced motion") {
  Controller c = withFaces(true, false, false);
  c.setPointer(12, 8);
  run(c, 0.5f);
  CHECK_NEAR(yaw(c.pose().rotate), 12 * (1 - std::exp(-5.0)), 0.3);
  c.play(Motion::ChinDip, 1, 1);
  run(c, 0.15f);
  CHECK(std::fabs(yaw(c.pose().rotate)) < 0.5f);
  run(c, 0.8f);
  CHECK_NEAR(yaw(c.pose().rotate), 12, 0.3);
  c.setPointer(0, 0);
  run(c, 1.0f);
  CHECK(std::fabs(yaw(c.pose().rotate)) < 0.01f);
  c.setReducedMotion(true);
  c.setPointer(12, 8);
  run(c, 1.0f);
  CHECK(std::fabs(yaw(c.pose().rotate)) < 1e-4f);
}

TEST("facing eases in without a jump, and stays during motions, under reduced motion and after a stop") {
  Controller c = withFaces(true, false, false);
  run(c, 0.1f);
  c.setFacing(32, 0);
  float last = yaw(c.pose().rotate), largest = 0;
  for (float t = 0; t < 1.5f; t += kDt) {
    c.update(kDt);
    const float now = yaw(c.pose().rotate);
    CHECK(now >= last - 1e-3f && now < 32.01f);
    largest = std::max(largest, now - last);
    last = now;
  }
  CHECK_NEAR(last, 32, 0.2);
  CHECK(largest < 3);
  for (Motion motion : {Motion::ChinDip, Motion::LittleHop}) {
    c.play(motion, 1, 1);
    for (int i = 0; i < 60; i++) {
      c.update(kDt);
      CHECK_NEAR(yaw(c.pose().rotate), 32, 1);
    }
  }
  c.stop();
  CHECK_NEAR(yaw(c.pose().rotate), 32, 0.2);
  c.setReducedMotion(true);
  run(c, 0.5f);
  CHECK_NEAR(yaw(c.pose().rotate), 32, 1e-3);
  c.setFacing(-20, 0);
  CHECK_NEAR(yaw(c.pose().rotate), -20, 1e-3);
}

TEST("facing adds to a turn of the body, and is there at once before the first update") {
  Controller c = withFaces(true, false, false), front = withFaces(true, false, false);
  c.setFacing(-30, 0);
  CHECK_NEAR(yaw(c.pose().rotate), -30, 1e-3);
  c.play(Motion::LookAround, 1, 1);
  front.play(Motion::LookAround, 1, 1);
  for (int i = 0; i < 100; i++) {
    c.update(kDt);
    front.update(kDt);
    CHECK_NEAR(yaw(c.pose().rotate), yaw(front.pose().rotate) - 30, 0.05);
  }
}

TEST("interrupting twice keeps the pose continuous") {
  Controller c = withFaces(true, false, false);
  c.play(Motion::LookAround, 1, 1);
  run(c, 0.6f);
  float last = yaw(c.pose().rotate), largest = 0;
  c.play(Motion::DoubleTake, 1, 1);
  for (int i = 0; i < 60; i++) {
    if (i == 6) c.play(Motion::Peek, 1, 1);
    c.update(kDt);
    float now = yaw(c.pose().rotate);
    largest = std::max(largest, std::fabs(now - last));
    last = now;
  }
  CHECK(largest < 3.0f);
}

TEST("an attachment turns over with the body during a backflip") {
  Frame f;
  f.center = {0, 0, 0};
  f.minY = -0.5f;
  f.height = 1;
  f.radius = 0.5f;
  Controller c = withFaces(true, false, false);
  c.play(Motion::Backflip, 1, 1);
  run(c, 0.75f);
  glm::mat4 head = glm::translate(glm::mat4(1.0f), glm::vec3(0, 0.5f, 0));
  glm::mat4 m = attachmentMatrix(c.pose(), f, head, glm::mat4(1.0f), FollowMode::Rigid);
  CHECK(m[3].y < 0.0f);
  CHECK(m[1].y < -0.9f);
}
