#include <algorithm>
#include <cmath>
#include <map>

#include "check.hpp"
#include "core/behavior.hpp"
#include "core/controller.hpp"
#include "core/motions.hpp"

using namespace ace;

namespace {

constexpr float kDt = 1.0f / 120.0f;

Controller eyed() {
  Controller c(11);
  Capabilities caps;
  caps.face[0] = caps.face[1] = true;
  c.setModel(caps, MotionConfig{});
  return c;
}

struct Start {
  float t;
  Motion motion;
};

std::vector<Start> record(Controller& c, float seconds, float from = 0.0f) {
  std::vector<Start> out;
  uint32_t seen = c.activityStarts();
  float t = from;
  for (int i = 0; i < int(std::lround(seconds / kDt)); i++) {
    c.update(kDt);
    t += kDt;
    if (c.activityStarts() != seen) {
      seen = c.activityStarts();
      out.push_back({t, c.lastActivityStart()});
    }
  }
  return out;
}

Group sequence(std::vector<Motion> motions, GroupMode mode = GroupMode::Sequence) {
  Group g{mode, false, {}};
  for (Motion m : motions) g.actions.push_back({m});
  return g;
}

Idle idleOf(std::vector<Action> actions, float lo, float hi, Selection s = Selection::Random) {
  return {s, MirrorMode::None, false, lo, hi, std::move(actions)};
}

float pitchOf(const Pose& p) { return glm::degrees(2.0f * std::atan2(p.rotate.x, p.rotate.w)); }
float rollOf(const Pose& p) { return glm::degrees(2.0f * std::atan2(p.rotate.z, p.rotate.w)); }

}

TEST("every standard definition survives encoding and decoding unchanged") {
  for (int a = 0; a < kActivityCount; a++) {
    std::vector<float> encoded = encodeBehavior(defaultBehavior(Activity(a)));
    BehaviorDefinition decoded;
    CHECK(decodeBehavior(encoded.data(), encoded.size(), decoded));
    CHECK(encodeBehavior(decoded) == encoded);
  }
}

TEST("decoding rejects base motions, overlapping parallel groups and bad intervals") {
  BehaviorDefinition d;
  d.onEnter = sequence({Motion::SlowNod, Motion::CuriousTilt}, GroupMode::Parallel);
  std::vector<float> e = encodeBehavior(d);
  BehaviorDefinition out;
  CHECK(!decodeBehavior(e.data(), e.size(), out));

  d.onEnter = sequence({Motion::SlowNod, Motion::Wink}, GroupMode::Parallel);
  e = encodeBehavior(d);
  CHECK(decodeBehavior(e.data(), e.size(), out));

  d.onEnter = sequence({Motion::EyeSmile, Motion::Wink}, GroupMode::Parallel);
  e = encodeBehavior(d);
  CHECK(!decodeBehavior(e.data(), e.size(), out));

  d.onEnter = sequence({Motion::Breathe});
  e = encodeBehavior(d);
  CHECK(!decodeBehavior(e.data(), e.size(), out));

  d.onEnter.reset();
  d.idle = idleOf({{Motion::SlowNod}}, 3, 2);
  e = encodeBehavior(d);
  CHECK(!decodeBehavior(e.data(), e.size(), out));

  e.push_back(0);
  CHECK(!decodeBehavior(e.data(), e.size(), out));
}

TEST("a sequence plays its animations one after another, then the idle starts") {
  Controller c = eyed();
  BehaviorDefinition d;
  d.onEnter = sequence({Motion::SlowNod, Motion::TurnToProfile});
  d.idle = idleOf({{Motion::Wink}}, 1, 1);
  c.setBehavior(Activity::Working, d);
  c.setActivity(Activity::Working);
  CHECK(c.lastActivityStart() == Motion::SlowNod);
  std::vector<Start> starts = record(c, 6);
  CHECK(starts.size() >= 2);
  CHECK(starts[0].motion == Motion::TurnToProfile);
  CHECK_NEAR(starts[0].t, 1.3, 2 * kDt);
  CHECK(starts[1].motion == Motion::Wink);
  CHECK_NEAR(starts[1].t, 1.3 + 2.0 + 1.0, 3 * kDt);
}

TEST("a parallel group starts together and waits for the longest") {
  Controller c = eyed();
  BehaviorDefinition d;
  d.onEnter = sequence({Motion::SlowNod, Motion::Wink}, GroupMode::Parallel);
  d.idle = idleOf({{Motion::LookAround}}, 0, 0);
  c.setBehavior(Activity::Working, d);
  c.setActivity(Activity::Working);
  std::vector<Start> starts = record(c, 0.3f);
  Pose p = c.pose();
  CHECK(pitchOf(p) > 5);
  CHECK(p.face[0] > 0.9f);
  CHECK(starts.empty());
  starts = record(c, 1.5f, 0.3f);
  CHECK(!starts.empty());
  CHECK(starts[0].motion == Motion::LookAround);
  CHECK_NEAR(starts[0].t, 1.3, 2 * kDt);
}

TEST("random selection follows the weights and the interval stays in range") {
  Controller c = eyed();
  BehaviorDefinition d;
  d.idle = idleOf({{Motion::Wink, 3, 1, 3}, {Motion::DoubleBlink, 3, 1, 1}}, 0.0f, 0.05f);
  c.setBehavior(Activity::Working, d);
  c.setActivity(Activity::Working);
  std::map<Motion, int> counts;
  int total = 0;
  float lastEnd = 0;
  float minGap = 1e9f, maxGap = 0;
  uint32_t seen = c.activityStarts();
  float t = 0;
  while (total < 10000) {
    c.update(kDt);
    t += kDt;
    if (c.activityStarts() != seen) {
      seen = c.activityStarts();
      Motion m = c.lastActivityStart();
      counts[m]++;
      if (total > 0) {
        float gap = t - lastEnd;
        minGap = std::min(minGap, gap);
        maxGap = std::max(maxGap, gap);
      }
      lastEnd = t + motionDef(m).duration / 3.0f;
      total++;
    }
  }
  CHECK_NEAR(counts[Motion::Wink] / 10000.0, 0.75, 0.03);
  CHECK(minGap >= -2 * kDt);
  CHECK(maxGap <= 0.05f + 3 * kDt);
}

TEST("sequence selection walks the list in order") {
  Controller c = eyed();
  BehaviorDefinition d;
  d.idle = idleOf({{Motion::Wink}, {Motion::SlowNod}, {Motion::ChinDip}}, 0.1f, 0.1f, Selection::Sequence);
  c.setBehavior(Activity::Working, d);
  c.setActivity(Activity::Working);
  std::vector<Start> starts = record(c, 6);
  CHECK(starts.size() >= 5);
  const Motion order[] = {Motion::Wink, Motion::SlowNod, Motion::ChinDip};
  for (size_t i = 0; i < 5; i++) CHECK(starts[i].motion == order[i % 3]);
}

TEST("changing activity plays the old exit, then the new entry") {
  Controller c = eyed();
  BehaviorDefinition a;
  a.onExit = sequence({Motion::TurnToProfile});
  BehaviorDefinition b;
  b.onEnter = sequence({Motion::SlowNod});
  b.onExit = sequence({Motion::LittleShiver});
  BehaviorDefinition z;
  z.onEnter = sequence({Motion::ChinDip});
  c.setBehavior(Activity::Working, a);
  c.setBehavior(Activity::Searching, b);
  c.setBehavior(Activity::Creating, z);
  c.setActivity(Activity::Working);
  record(c, 1);
  c.setActivity(Activity::Searching);
  CHECK(c.lastActivityStart() == Motion::TurnToProfile);
  std::vector<Start> starts = record(c, 2.5f);
  CHECK(!starts.empty());
  CHECK(starts[0].motion == Motion::SlowNod);
  CHECK_NEAR(starts[0].t, 2.0, 2 * kDt);
}

TEST("a change during an exit skips the exit of the activity that never entered") {
  Controller c = eyed();
  BehaviorDefinition a;
  a.onExit = sequence({Motion::TurnToProfile});
  BehaviorDefinition b;
  b.onEnter = sequence({Motion::SlowNod});
  b.onExit = sequence({Motion::LittleShiver});
  BehaviorDefinition z;
  z.onEnter = sequence({Motion::ChinDip});
  c.setBehavior(Activity::Working, a);
  c.setBehavior(Activity::Searching, b);
  c.setBehavior(Activity::Creating, z);
  c.setActivity(Activity::Working);
  record(c, 1);
  c.setActivity(Activity::Searching);
  record(c, 0.5f);
  uint32_t before = c.activityStarts();
  c.setActivity(Activity::Creating);
  CHECK(c.activityStarts() == before + 1);
  CHECK(c.lastActivityStart() == Motion::ChinDip);
}

TEST("overriding the current activity moves to the new idle without replaying the entry") {
  Controller c = eyed();
  c.setActivity(Activity::Thinking);
  record(c, 0.3f);
  CHECK(rollOf(c.pose()) > 5);
  BehaviorDefinition d;
  d.onEnter = sequence({Motion::TurnToProfile});
  d.idle = idleOf({{Motion::SlowNod}}, 0.5f, 0.5f);
  uint32_t before = c.activityStarts();
  c.setBehavior(Activity::Thinking, d);
  CHECK(c.activityStarts() == before);
  std::vector<Start> starts = record(c, 1);
  CHECK(std::fabs(rollOf(c.pose())) < 0.5f);
  CHECK(!starts.empty());
  CHECK(starts[0].motion == Motion::SlowNod);
  CHECK_NEAR(starts[0].t, 0.5, 2 * kDt);
}

TEST("a sequence skips a step that an explicit play is holding") {
  Controller c = eyed();
  BehaviorDefinition d;
  d.onEnter = sequence({Motion::SlowNod, Motion::Wink});
  c.setBehavior(Activity::Working, d);
  CHECK(c.play(Motion::TurnToProfile, 1, 1) == PlayResult::Started);
  c.setActivity(Activity::Working);
  CHECK(c.lastActivityStart() == Motion::Wink);
  record(c, 0.3f);
  CHECK(c.pose().face[0] > 0.5f);
  CHECK(c.takeEvents().size() == 1);
}

TEST("an explicit play cancels a behavior step and the sequence moves on") {
  Controller c = eyed();
  BehaviorDefinition d;
  d.onEnter = sequence({Motion::TurnToProfile, Motion::Wink});
  c.setBehavior(Activity::Working, d);
  c.setActivity(Activity::Working);
  record(c, 0.5f);
  CHECK(c.play(Motion::SlowNod, 1, 1) == PlayResult::Started);
  std::vector<Start> starts = record(c, 0.1f);
  CHECK(starts.size() == 1);
  CHECK(starts[0].motion == Motion::Wink);
}

TEST("the posture comes from the definition") {
  Controller c = eyed();
  BehaviorDefinition d;
  d.posture = Posture::Drowsy;
  c.setBehavior(Activity::Working, d);
  c.setActivity(Activity::Working);
  record(c, 2);
  CHECK(c.pose().face[0] > 0.8f);
  c.setBehavior(Activity::Working, std::nullopt);
  record(c, 2);
  CHECK(c.pose().face[0] < 0.05f);
}

TEST("accessories follow the activity and survive rapid switching") {
  Controller c = eyed();
  BehaviorDefinition d;
  d.accessories = {{"eyewear", 7}};
  d.onEnter = sequence({Motion::TurnToProfile});
  d.onExit = sequence({Motion::LittleHop});
  c.setBehavior(Activity::Searching, d);
  CHECK(c.behaviorSlots().size() == 1 && c.behaviorSlots()[0].asset == 7);
  uint32_t v = c.accessoriesVersion();
  c.setActivity(Activity::Searching);
  CHECK(c.accessoriesVersion() != v);
  CHECK(c.behaviorAccessories().size() == 1);
  for (int i = 0; i < 100; i++) {
    c.setActivity(Activity(i % kActivityCount));
    c.update(kDt);
  }
  c.setActivity(Activity::Ready);
  CHECK(c.behaviorAccessories().empty());
  record(c, 20);
  CHECK(std::fabs(pitchOf(c.pose())) < 0.5f);
  CHECK(std::fabs(c.pose().translate.y) < 0.02f);
}

TEST("stop returns to None without playing the exit and keeps overrides") {
  Controller c = eyed();
  BehaviorDefinition d;
  d.onExit = sequence({Motion::TurnToProfile});
  c.setBehavior(Activity::Working, d);
  c.setActivity(Activity::Working);
  uint32_t before = c.activityStarts();
  c.stop();
  CHECK(c.activityStarts() == before);
  CHECK(c.activity() == Activity::None);
  CHECK(c.behavior(Activity::Working).onExit.has_value());
}

TEST("changing only the accessories of the current activity keeps its animation running") {
  BehaviorDefinition d;
  d.onEnter = sequence({Motion::TurnToProfile});
  auto start = [&] {
    Controller c = eyed();
    c.setBehavior(Activity::Searching, d);
    c.setActivity(Activity::Searching);
    record(c, 0.4f);
    return c;
  };
  Controller untouched = start(), dressed = start(), changed = start();
  BehaviorDefinition withHat = d;
  withHat.accessories = {{"headwear", 7}};
  uint32_t v = dressed.accessoriesVersion();
  dressed.setBehavior(Activity::Searching, withHat);
  CHECK(dressed.accessoriesVersion() != v);
  CHECK(dressed.behaviorAccessories().size() == 1);
  BehaviorDefinition hop = d;
  hop.onEnter = sequence({Motion::LittleHop});
  changed.setBehavior(Activity::Searching, hop);
  for (Controller* c : {&untouched, &dressed, &changed}) record(*c, 0.5f);
  auto yaw = [](const Controller& c) { return glm::degrees(glm::yaw(c.pose().rotate)); };
  CHECK(std::abs(yaw(untouched)) > 5.0f);
  CHECK_NEAR(yaw(dressed), yaw(untouched), 1e-4);
  CHECK(std::abs(yaw(changed) - yaw(untouched)) > 5.0f);
}
