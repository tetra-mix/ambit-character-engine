#include "behavior.hpp"

#include <cmath>

#include "motions.hpp"

namespace ace {
namespace {

Group single(Motion motion) { return {GroupMode::Sequence, false, {{motion}}}; }

Idle randomIdle(float minSeconds, float maxSeconds, std::vector<Motion> motions,
                MirrorMode mirror = MirrorMode::Random) {
  Idle idle{Selection::Random, mirror, true, minSeconds, maxSeconds, {}};
  for (Motion m : motions) idle.actions.push_back({m});
  return idle;
}

class Reader {
 public:
  Reader(const float* data, size_t size) : data_(data), size_(size) {}

  bool next(float& out) {
    if (at_ >= size_ || !std::isfinite(data_[at_])) return false;
    out = data_[at_++];
    return true;
  }

  bool integer(int& out, int lo, int hi) {
    float v;
    if (!next(v) || v != std::floor(v) || v < float(lo) || v > float(hi)) return false;
    out = int(v);
    return true;
  }

  bool range(float& out, float lo, float hi) { return next(out) && out >= lo && out <= hi; }
  bool done() const { return at_ == size_; }

 private:
  const float* data_;
  size_t size_;
  size_t at_ = 0;
};

bool readAction(Reader& r, Action& a, bool weighted) {
  int motion;
  if (!r.integer(motion, 0, kMotionCount - 1) || isBase(Motion(motion))) return false;
  a.motion = Motion(motion);
  if (!r.range(a.speed, 0.25f, 3.0f) || !r.range(a.intensity, 0.0f, 1.0f)) return false;
  if (!weighted) return true;
  return r.range(a.weight, 0.0f, 1000.0f) && a.weight > 0.0f;
}

bool readGroup(Reader& r, std::optional<Group>& out) {
  int has, mode, mirror, count;
  if (!r.integer(has, 0, 1)) return false;
  if (!has) return true;
  if (!r.integer(mode, 0, 1) || !r.integer(mirror, 0, 1) || !r.integer(count, 1, int(kMaxGroupActions))) return false;
  Group g{GroupMode(mode), mirror == 1, std::vector<Action>(size_t(count))};
  for (Action& a : g.actions) {
    if (!readAction(r, a, false)) return false;
  }
  if (g.mode == GroupMode::Parallel && channelsOverlap(g)) return false;
  out = std::move(g);
  return true;
}

bool readIdle(Reader& r, std::optional<Idle>& out) {
  int has, selection, mirror, avoid, count;
  float lo, hi;
  if (!r.integer(has, 0, 1)) return false;
  if (!has) return true;
  if (!r.integer(selection, 0, 1) || !r.integer(mirror, 0, 2) || !r.integer(avoid, 0, 1)) return false;
  if (!r.range(lo, 0.0f, kMaxInterval * 1000.0f) || !r.range(hi, lo, kMaxInterval * 1000.0f)) return false;
  if (!r.integer(count, 1, int(kMaxIdleActions))) return false;
  Idle idle{Selection(selection), MirrorMode(mirror), avoid == 1, lo / 1000.0f, hi / 1000.0f,
            std::vector<Action>(size_t(count))};
  for (Action& a : idle.actions) {
    if (!readAction(r, a, true)) return false;
  }
  out = std::move(idle);
  return true;
}

void writeGroup(std::vector<float>& out, const std::optional<Group>& g) {
  out.push_back(g ? 1.0f : 0.0f);
  if (!g) return;
  out.insert(out.end(), {float(g->mode), g->mirror ? 1.0f : 0.0f, float(g->actions.size())});
  for (const Action& a : g->actions) out.insert(out.end(), {float(a.motion), a.speed, a.intensity});
}

}

PostureValues postureValues(Posture posture) {
  switch (posture) {
    case Posture::Neutral: return {};
    case Posture::Bowed: return {0.1f, 3.0f, 1.0f, 1.0f, false};
    case Posture::Attentive: return {0.0f, -5.0f, 1.0f, 1.0f, true};
    case Posture::Drowsy: return {0.85f, 10.0f, 0.97f, 1.8f, false};
    case Posture::Tired: return {0.35f, 5.0f, 0.985f, 1.5f, false};
  }
  return {};
}

BehaviorDefinition defaultBehavior(Activity activity) {
  using M = Motion;
  switch (activity) {
    case Activity::None: return {Posture::Neutral, {}, randomIdle(8, 14, {M::LookAround, M::RockToRest, M::DoubleBlink, M::EyeSmile}), {}, {}};
    case Activity::Working:
      return {Posture::Neutral, single(M::KeyPress), randomIdle(4, 8, {M::KeyPress, M::LeanInToRead, M::SlowNod, M::ChinDip}), {}, {}};
    case Activity::Searching:
      return {Posture::Neutral, single(M::LookAround), randomIdle(2, 4, {M::LookAround, M::Peek, M::ReadBelow}, MirrorMode::Alternate), {}, {}};
    case Activity::Creating:
      return {Posture::Neutral, single(M::SquishAndStretch),
              randomIdle(3, 6, {M::Shimmy, M::PerkLittleHop, M::CuriousTilt, M::DriftUp}), {}, {}};
    case Activity::Payment: return {Posture::Bowed, single(M::TakeABow), randomIdle(6, 10, {M::MeetingListen, M::DoubleBlink}), {}, {}};
    case Activity::Thinking:
      return {Posture::Neutral, single(M::CuriousTilt),
              randomIdle(3, 6, {M::ThinkingConsideringTwoOptions, M::WatchOverhead, M::ThinkingInspecting, M::LookUpAndNod}), {}, {}};
    case Activity::NeedsInput:
      return {Posture::Attentive, single(M::ComeCloser),
              randomIdle(4, 7, {M::LeanCloser, M::DoubleTake, M::CuriousTilt, M::DoubleBlink}), {}, {}};
    case Activity::Ready: return {Posture::Neutral, single(M::LittleHop), randomIdle(6, 10, {M::EyeSmile, M::SquishAndStretch}), {}, {}};
    case Activity::Paused: return {Posture::Drowsy, single(M::SlowToOpen), randomIdle(6, 10, {M::ChinDip, M::SlowToOpen}), {}, {}};
    case Activity::Error: return {Posture::Neutral, single(M::LittleShiver), randomIdle(5, 8, {M::ThinkingDisagreeing, M::ChinDip}), {}, {}};
    case Activity::Throttled: return {Posture::Tired, single(M::ChinDip), randomIdle(6, 10, {M::RockToRest, M::Squint}), {}, {}};
  }
  return {};
}

bool channelsOverlap(const Group& group) {
  ChannelMask used = 0;
  for (const Action& a : group.actions) {
    ChannelMask c = motionDef(a.motion).channels;
    if (used & c) return true;
    used |= c;
  }
  return false;
}

std::vector<float> encodeBehavior(const BehaviorDefinition& d) {
  std::vector<float> out{float(d.posture)};
  writeGroup(out, d.onEnter);
  out.push_back(d.idle ? 1.0f : 0.0f);
  if (d.idle) {
    const Idle& i = *d.idle;
    out.insert(out.end(), {float(i.selection), float(i.mirror), i.avoidRepeat ? 1.0f : 0.0f, i.minInterval * 1000.0f,
                           i.maxInterval * 1000.0f, float(i.actions.size())});
    for (const Action& a : i.actions) out.insert(out.end(), {float(a.motion), a.speed, a.intensity, a.weight});
  }
  writeGroup(out, d.onExit);
  return out;
}

bool decodeGroup(const float* data, size_t size, std::optional<Group>& out) {
  Reader r(data, size);
  std::optional<Group> g;
  if (!readGroup(r, g) || !r.done()) return false;
  out = std::move(g);
  return true;
}

bool decodeBehavior(const float* data, size_t size, BehaviorDefinition& out) {
  Reader r(data, size);
  BehaviorDefinition d;
  int posture;
  if (!r.integer(posture, 0, kPostureCount - 1)) return false;
  d.posture = Posture(posture);
  if (!readGroup(r, d.onEnter) || !readIdle(r, d.idle) || !readGroup(r, d.onExit) || !r.done()) return false;
  out = std::move(d);
  return true;
}

}
