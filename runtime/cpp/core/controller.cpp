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
  bool alternateMirror = false;
};

ActivityPlan planFor(Activity activity) {
  using M = Motion;
  switch (activity) {
    case Activity::None: return {std::nullopt, 8, 14, {M::LookAround, M::RockToRest, M::DoubleBlink, M::EyeSmile}};
    case Activity::Working: return {M::KeyPress, 4, 8, {M::KeyPress, M::LeanInToRead, M::SlowNod, M::ChinDip}};
    case Activity::Searching: return {M::LookAround, 2, 4, {M::LookAround, M::Peek, M::ReadBelow}, true};
    case Activity::Creating: return {M::SquishAndStretch, 3, 6, {M::Shimmy, M::PerkLittleHop, M::CuriousTilt, M::DriftUp}};
    case Activity::Payment: return {M::TakeABow, 6, 10, {M::MeetingListen, M::DoubleBlink}};
    case Activity::Thinking:
      return {M::CuriousTilt, 3, 6,
              {M::ThinkingConsideringTwoOptions, M::WatchOverhead, M::ThinkingInspecting, M::LookUpAndNod}};
    case Activity::NeedsInput: return {M::ComeCloser, 4, 7, {M::LeanCloser, M::DoubleTake, M::CuriousTilt, M::DoubleBlink}};
    case Activity::Ready: return {M::LittleHop, 6, 10, {M::EyeSmile, M::SquishAndStretch}};
    case Activity::Paused: return {M::SlowToOpen, 6, 10, {M::ChinDip, M::SlowToOpen}};
    case Activity::Error: return {M::LittleShiver, 5, 8, {M::ThinkingDisagreeing, M::ChinDip}};
    case Activity::Throttled: return {M::ChinDip, 6, 10, {M::RockToRest, M::Squint}};
  }
  return {};
}

struct Mood {
  float eye = 0.0f;
  float pitch = 0.0f;
  float sink = 1.0f;
  float breathePeriod = 1.0f;
  bool floating = true;
};

Mood moodFor(Activity activity) {
  switch (activity) {
    case Activity::Payment: return {0.1f, 3.0f, 1.0f, 1.0f, false};
    case Activity::NeedsInput: return {0.0f, -5.0f, 1.0f, 1.0f, true};
    case Activity::Paused: return {0.85f, 10.0f, 0.97f, 1.8f, false};
    case Activity::Throttled: return {0.35f, 5.0f, 0.985f, 1.5f, false};
    default: return {};
  }
}

constexpr float kBodyBlend = 0.12f;
constexpr float kEyeBlend = 0.04f;
constexpr float kAmplitudeRamp = 0.5f;
constexpr float kMoodRate = 6.0f;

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
  ChannelMask c = motionDef(motion).required;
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
  lastGesture_ = std::nullopt;
  nextMirror_ = false;
  const ActivityPlan plan = planFor(activity);
  bool bodyAllowed = !reduced_ || !plan.entry || !(motionDef(*plan.entry).channels & bit(Body));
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
  std::vector<Motion> choices;
  for (Motion m : plan.gestures) {
    bool allowed = supports(m) && !(reduced_ && (motionDef(m).channels & bit(Body)));
    if (allowed && (m != lastGesture_ || plan.gestures.size() == 1)) choices.push_back(m);
  }
  if (choices.empty()) {
    startActivityTimer();
    return;
  }
  Motion motion = choices[std::min(size_t(uniform(0, float(choices.size()))), choices.size() - 1)];
  bool mirror = plan.alternateMirror ? nextMirror_ : uniform(0, 1) < 0.5f;
  if (tryStart(motion, false, Source::Activity, 1, 1, mirror)) {
    lastGesture_ = motion;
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
  const MotionDef def = motionDef(motion);
  ChannelMask channels = autoBlink ? ChannelMask(bit(EyeL) | bit(EyeR)) : def.channels;
  for (int e = 0; e < 2; e++) {
    ChannelMask eye = bit(Channel(EyeL + e));
    bool optional = !autoBlink && !(def.required & eye);
    if (optional && (!caps_.eye[e] || lock_[e])) channels &= ChannelMask(~eye);
  }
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
  lastGesture_ = std::nullopt;
  nextMirror_ = false;
  mood_ = CurrentMood{};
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

  const Mood mood = moodFor(activity_);
  float follow = std::min(1.0f, dt * kMoodRate);
  mood_.eye += (mood.eye - mood_.eye) * follow;
  mood_.pitch += (mood.pitch - mood_.pitch) * follow;
  mood_.sink += (mood.sink - mood_.sink) * follow;
  float breathePeriod = kBreathePeriod * mood.breathePeriod;
  breathePhase_ = std::fmod(breathePhase_ + dt * baseSpeed_[0] / breathePeriod, 1.0f);
  floatPhase_ = std::fmod(floatPhase_ + dt * baseSpeed_[1] / kFloatPeriod, 1.0f);
  bool floating = mood.floating && !reduced_;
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
    out.body.grow = f.grow + (out.body.grow - f.grow) * a;
  }
  for (int e = 0; e < 2; e++) {
    float r = blend_.remaining[EyeL + e];
    if (r > 0) {
      float a = smoothstep01(1.0f - r / kEyeBlend);
      out.eye[e] = blend_.from.eye[e] + (out.eye[e] - blend_.from.eye[e]) * a;
    }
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
  p.rotate = s.body.rotate * glm::angleAxis(glm::radians(mood_.pitch), glm::vec3(1, 0, 0));
  p.scaleY = s.body.scaleY * breathe * mood_.sink;
  p.grow = s.body.grow;
  for (int e = 0; e < 2; e++) {
    p.eye[e] = lock_[e] ? *lock_[e] : mood_.eye + (1.0f - mood_.eye) * s.eye[e];
  }
  return p;
}

}
