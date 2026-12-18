#include "controller.hpp"

#include <algorithm>
#include <cmath>
#include <glm/gtc/constants.hpp>
#include <utility>

namespace ace {
namespace {

struct ActivityPlan {
  std::optional<Motion> entry;
  float minInterval;
  float maxInterval;
  std::vector<Motion> gestures;
  bool alternateMirror;
};

ActivityPlan planFor(Activity activity) {
  switch (activity) {
    case Activity::None: return {std::nullopt, 8, 14, {Motion::LookAround}, false};
    case Activity::Working: return {Motion::SlowNod, 5, 9, {Motion::CuriousTilt}, false};
    case Activity::Searching: return {Motion::LookAround, 2, 4, {Motion::LookAround}, true};
    case Activity::Creating: return {Motion::CuriousTilt, 4, 8, {Motion::SlowNod, Motion::CuriousTilt}, false};
    case Activity::Thinking: return {Motion::CuriousTilt, 3, 6, {Motion::LookAround, Motion::CuriousTilt}, false};
    case Activity::NeedsInput: return {std::nullopt, 6, 10, {Motion::DoubleBlink}, false};
    case Activity::Ready: return {Motion::LittleHop, 0, 0, {}, false};
    case Activity::Error: return {Motion::LittleShiver, 0, 0, {}, false};
    case Activity::Payment:
    case Activity::Paused:
    case Activity::Throttled: return {std::nullopt, 0, 0, {}, false};
  }
  return {};
}

constexpr float kBodyBlend = 0.12f;
constexpr float kEyeBlend = 0.04f;
constexpr float kThrottledBreathe = 1.5f;
constexpr float kAmplitudeRamp = 0.5f;

float blendDuration(int channel) { return channel == Body ? kBodyBlend : kEyeBlend; }

}

Controller::Controller(uint64_t seed) : rng_(seed) {
  blinkDue_ = uniform(3, 7);
  startActivityTimer();
}

float Controller::uniform(float lo, float hi) {
  float u = float(rng_() >> 40) * (1.0f / 16777216.0f);
  return lo + (hi - lo) * u;
}

bool Controller::supports(Motion motion) const {
  ChannelMask c = motionDef(motion).channels;
  if ((c & bit(EyeL)) && !caps_.eye[0]) return false;
  if ((c & bit(EyeR)) && !caps_.eye[1]) return false;
  return true;
}

std::vector<Event> Controller::takeEvents() { return std::exchange(events_, {}); }

void Controller::setModel(Capabilities caps, MotionConfig config) {
  caps_ = caps;
  config_ = config;
  clearMotions();
}

void Controller::clearMotions() {
  while (!tracks_.empty()) cancelTrack(tracks_.size() - 1, true);
  lock_[0] = lock_[1] = std::nullopt;
  blend_ = Blend{};
  for (int i = 0; i < 2; i++) {
    baseSpeed_[i] = 1.0f;
    baseIntensity_[i] = 1.0f;
  }
}

void Controller::setActivity(Activity activity) {
  if (activity == activity_) return;
  activityTimer_ = Timer::Off;
  cancelWhere([](const Track& t) { return t.source == Source::Activity; });
  activity_ = activity;
  candidate_ = 0;
  nextMirror_ = false;
  const ActivityPlan plan = planFor(activity);
  bool bodyAllowed = !reduced_ || !plan.entry || motionDef(*plan.entry).channels != bit(Body);
  if (plan.entry && bodyAllowed && tryStart(*plan.entry, false, Source::Activity, 1, 1, nextMirror_)) {
    if (plan.alternateMirror) nextMirror_ = !nextMirror_;
    activityTimer_ = Timer::WaitingTrack;
    return;
  }
  startActivityTimer();
}

void Controller::startActivityTimer() {
  const ActivityPlan plan = planFor(activity_);
  if (plan.gestures.empty()) {
    activityTimer_ = Timer::Off;
    return;
  }
  activityTimer_ = Timer::Counting;
  activityDue_ = uniform(plan.minInterval, plan.maxInterval);
}

void Controller::fireActivityGesture() {
  const ActivityPlan plan = planFor(activity_);
  Motion motion = plan.gestures[candidate_ % plan.gestures.size()];
  bool allowed = !(reduced_ && (motionDef(motion).channels & bit(Body)));
  bool mirror = plan.alternateMirror && nextMirror_;
  if (allowed && tryStart(motion, false, Source::Activity, 1, 1, mirror)) {
    candidate_++;
    if (plan.alternateMirror) nextMirror_ = !nextMirror_;
    activityTimer_ = Timer::WaitingTrack;
    return;
  }
  startActivityTimer();
}

void Controller::onActivityTrackEnded() {
  if (activityTimer_ == Timer::WaitingTrack) startActivityTimer();
}

PlayResult Controller::play(Motion motion, float speed, float intensity) {
  if (!supports(motion)) return PlayResult::Unsupported;
  if (!clockRuns()) return PlayResult::Blocked;
  if (isBase(motion)) {
    int i = motion == Motion::Breathe ? 0 : 1;
    baseSpeed_[i] = speed;
    baseIntensity_[i] = intensity;
    return PlayResult::Started;
  }
  return tryStart(motion, false, Source::Play, speed, intensity, false) ? PlayResult::Started : PlayResult::Blocked;
}

bool Controller::tryStart(Motion motion, bool autoBlink, Source source, float speed, float intensity, bool mirror) {
  if (!autoBlink && !supports(motion)) return false;
  ChannelMask channels = autoBlink ? ChannelMask(bit(EyeL) | bit(EyeR)) : motionDef(motion).channels;
  if ((channels & bit(EyeL)) && lock_[0]) return false;
  if ((channels & bit(EyeR)) && lock_[1]) return false;
  for (const Track& t : tracks_) {
    if ((t.channels & channels) && t.source > source) return false;
  }
  for (size_t i = tracks_.size(); i-- > 0;) {
    if (tracks_[i].channels & channels) cancelTrack(i, false);
  }
  tracks_.push_back({motion, autoBlink, source, channels, 0.0f, speed, intensity, mirror});
  if (source == Source::Play) events_.push_back({EventType::Start, motion, EndReason::Finished});
  return true;
}

void Controller::cancelTrack(size_t index, bool snap) {
  Track track = tracks_[index];
  if (!snap) {
    MotionSample now = channels();
    for (int c = 0; c < kChannelCount; c++) {
      if (!(track.channels & (1u << c))) continue;
      if (c == Body) {
        blend_.from.body = now.body;
      } else {
        blend_.from.eye[c - 1] = now.eye[c - 1];
      }
      blend_.remaining[c] = blendDuration(c);
    }
  } else {
    for (float& r : blend_.remaining) r = 0;
  }
  tracks_.erase(tracks_.begin() + index);
  if (track.source == Source::Play) events_.push_back({EventType::End, track.motion, EndReason::Cancelled});
  if (track.source == Source::Activity) onActivityTrackEnded();
}

void Controller::cancelWhere(bool (*pred)(const Track&)) {
  for (size_t i = tracks_.size(); i-- > 0;) {
    if (pred(tracks_[i])) cancelTrack(i, false);
  }
}

void Controller::finishTrack(size_t index) {
  Track track = tracks_[index];
  tracks_.erase(tracks_.begin() + index);
  if (track.source == Source::Play) events_.push_back({EventType::End, track.motion, EndReason::Finished});
  if (track.source == Source::Activity) onActivityTrackEnded();
}

bool Controller::setExpression(int eye, std::optional<float> weight) {
  if (!caps_.eye[eye]) return false;
  Channel channel = eye == 0 ? EyeL : EyeR;
  if (weight) {
    for (size_t i = tracks_.size(); i-- > 0;) {
      if (tracks_[i].channels & bit(channel)) cancelTrack(i, false);
    }
    lock_[eye] = *weight;
    return true;
  }
  if (lock_[eye]) {
    blend_.from.eye[eye] = *lock_[eye];
    blend_.remaining[channel] = clockRuns() ? kEyeBlend : 0.0f;
    lock_[eye] = std::nullopt;
  }
  return true;
}

void Controller::stop() {
  clearMotions();
  amplitude_[0] = amplitude_[1] = 1.0f;
  activity_ = Activity::None;
  candidate_ = 0;
  nextMirror_ = false;
  breathePhase_ = floatPhase_ = 0.0f;
  startActivityTimer();
  blinkDue_ = uniform(3, 7);
}

void Controller::setHalted(bool halted) { halted_ = halted; }

void Controller::setReducedMotion(bool reduced) {
  reduced_ = reduced;
  if (reduced) {
    cancelWhere([](const Track& t) { return t.source == Source::Activity && (t.channels & bit(Body)) != 0; });
  }
}

void Controller::update(float dt) {
  if (!clockRuns() || dt <= 0.0f) return;

  float breathePeriod = kBreathePeriod * (activity_ == Activity::Throttled ? kThrottledBreathe : 1.0f);
  breathePhase_ = std::fmod(breathePhase_ + dt * baseSpeed_[0] / breathePeriod, 1.0f);
  floatPhase_ = std::fmod(floatPhase_ + dt * baseSpeed_[1] / kFloatPeriod, 1.0f);
  bool floating = activity_ != Activity::Throttled && !reduced_;
  const float target[2] = {baseIntensity_[0], floating ? baseIntensity_[1] : 0.0f};
  for (int i = 0; i < 2; i++) {
    amplitude_[i] += std::clamp(target[i] - amplitude_[i], -dt / kAmplitudeRamp, dt / kAmplitudeRamp);
  }

  for (float& r : blend_.remaining) r = std::max(0.0f, r - dt);

  for (size_t i = tracks_.size(); i-- > 0;) {
    Track& t = tracks_[i];
    t.t += dt * t.speed;
    float duration = t.autoBlink ? kAutoBlinkDuration : motionDef(t.motion).duration;
    if (t.t >= duration) finishTrack(i);
  }

  if (activityTimer_ == Timer::Counting) {
    activityDue_ -= dt;
    if (activityDue_ <= 0.0f) fireActivityGesture();
  }

  if (caps_.eye[0] && caps_.eye[1]) {
    blinkDue_ -= dt;
    if (blinkDue_ <= 0.0f) {
      bool started = tryStart(Motion::DoubleBlink, true, Source::Idle, 1, 1, false);
      blinkDue_ = (started ? kAutoBlinkDuration : 0.0f) + uniform(3, 7);
    }
  }
}

MotionSample Controller::channels() const {
  MotionSample out;
  for (const Track& t : tracks_) {
    if (t.autoBlink) {
      float w = blinkBump(std::min(t.t / kAutoBlinkDuration, 1.0f)) * t.intensity;
      out.eye[0] = out.eye[1] = w;
      continue;
    }
    MotionSample s = sampleMotion(t.motion, std::min(t.t, motionDef(t.motion).duration), t.intensity, t.mirror, config_);
    if (t.channels & bit(Body)) out.body = s.body;
    if (t.channels & bit(EyeL)) out.eye[0] = s.eye[0];
    if (t.channels & bit(EyeR)) out.eye[1] = s.eye[1];
  }
  if (blend_.remaining[Body] > 0) {
    float a = smoothstep01(1.0f - blend_.remaining[Body] / kBodyBlend);
    const BodyOffset& f = blend_.from.body;
    out.body.translate = glm::mix(f.translate, out.body.translate, a);
    out.body.rotate = glm::slerp(f.rotate, out.body.rotate, a);
    out.body.scaleY = f.scaleY + (out.body.scaleY - f.scaleY) * a;
  }
  for (int e = 0; e < 2; e++) {
    float r = blend_.remaining[EyeL + e];
    if (r > 0) {
      float a = smoothstep01(1.0f - r / kEyeBlend);
      out.eye[e] = blend_.from.eye[e] + (out.eye[e] - blend_.from.eye[e]) * a;
    }
    if (lock_[e]) out.eye[e] = *lock_[e];
  }
  return out;
}

Pose Controller::pose() const {
  MotionSample s = channels();
  const float tau = glm::two_pi<float>();
  float breathe = 1.0f + kBreatheStretch * amplitude_[0] * (1.0f - std::cos(tau * breathePhase_)) * 0.5f;
  float lift = kFloatHeight * amplitude_[1] * std::sin(tau * floatPhase_);
  Pose p;
  p.translate = s.body.translate + glm::vec3(0, lift, 0);
  p.rotate = s.body.rotate;
  p.scaleY = s.body.scaleY * breathe;
  p.eye[0] = s.eye[0];
  p.eye[1] = s.eye[1];
  return p;
}

}
