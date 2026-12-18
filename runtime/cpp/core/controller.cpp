#include "controller.hpp"

#include <algorithm>
#include <cmath>
#include <glm/gtc/constants.hpp>
#include <utility>

namespace ace {
namespace {

constexpr float kBodyBlend = 0.12f;
constexpr float kEyeBlend = 0.04f;
constexpr float kAmplitudeRamp = 0.5f;
constexpr float kMoodRate = 6.0f;

float blendDuration(int channel) { return channel == Body ? kBodyBlend : kEyeBlend; }

}

Controller::Controller(uint64_t seed) : rng_(seed) {
  for (int a = 0; a < kActivityCount; a++) defaults_[a] = defaultBehavior(Activity(a));
  blinkDue_ = uniform(3, 7);
  enterActivity(Activity::None, false);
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
  run_++;
  phase_ = Phase::Idle;
  group_.reset();
  pendingAdvance_ = false;
  startIdleTimer();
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

const BehaviorDefinition& Controller::behavior(Activity activity) const {
  const auto& o = overrides_[int(activity)];
  return o ? *o : defaults_[int(activity)];
}

std::vector<int> Controller::behaviorAssets() const {
  std::vector<int> out;
  for (const auto& o : overrides_) {
    if (!o) continue;
    for (const SlotAsset& s : o->accessories) {
      if (s.asset > 0) out.push_back(s.asset);
    }
  }
  return out;
}

void Controller::setActivity(Activity activity) {
  if (activity == activity_) return;
  enterActivity(activity, true);
}

void Controller::setBehavior(Activity activity, std::optional<BehaviorDefinition> definition) {
  overrides_[int(activity)] = std::move(definition);
  if (activity == activity_) reloadBehavior();
}

void Controller::applyBehaviorState() {
  accessoriesVersion_++;
  lastGesture_ = std::nullopt;
  sequenceIndex_ = 0;
  alternateCount_ = 0;
}

void Controller::enterActivity(Activity activity, bool playExit) {
  bool entered = phase_ != Phase::Exit;
  std::optional<Group> exit = playExit && entered ? behavior(activity_).onExit : std::nullopt;
  activityTimer_ = Timer::Off;
  run_++;
  cancelWhere([](const Track& t) { return t.source == Source::Activity; });
  activity_ = activity;
  applyBehaviorState();
  beginGroup(Phase::Exit, exit);
  advance();
}

void Controller::reloadBehavior() {
  activityTimer_ = Timer::Off;
  run_++;
  cancelWhere([](const Track& t) { return t.source == Source::Activity; });
  applyBehaviorState();
  phase_ = Phase::Idle;
  group_.reset();
  pendingAdvance_ = false;
  startIdleTimer();
}

bool Controller::allowed(Motion motion) const {
  return supports(motion) && !(reduced_ && (motionDef(motion).channels & bit(Body)));
}

void Controller::beginGroup(Phase phase, const std::optional<Group>& group) {
  run_++;
  phase_ = phase;
  group_ = group;
  groupNext_ = 0;
  groupLive_ = 0;
  groupStarted_ = false;
  pendingAdvance_ = false;
}

void Controller::advance() {
  pendingAdvance_ = false;
  for (;;) {
    if (phase_ == Phase::Idle) return;
    if (group_ && group_->mode == GroupMode::Sequence) {
      while (groupNext_ < group_->actions.size()) {
        const Action& a = group_->actions[groupNext_++];
        if (allowed(a.motion) && tryStart(a.motion, false, Source::Activity, a.speed, a.intensity, group_->mirror)) {
          groupLive_ = 1;
          return;
        }
      }
    } else if (group_ && !groupStarted_) {
      groupStarted_ = true;
      for (const Action& a : group_->actions) {
        if (allowed(a.motion) && tryStart(a.motion, false, Source::Activity, a.speed, a.intensity, group_->mirror)) {
          groupLive_++;
        }
      }
      if (groupLive_ > 0) return;
    }
    if (phase_ == Phase::Exit) {
      beginGroup(Phase::Enter, behavior(activity_).onEnter);
      continue;
    }
    phase_ = Phase::Idle;
    group_.reset();
    startIdleTimer();
    return;
  }
}

void Controller::startIdleTimer() {
  const auto& idle = behavior(activity_).idle;
  if (!idle) {
    activityTimer_ = Timer::Off;
    return;
  }
  activityTimer_ = Timer::Counting;
  activityDue_ = uniform(idle->minInterval, idle->maxInterval);
}

void Controller::fireIdle() {
  const Idle& idle = *behavior(activity_).idle;
  const size_t n = idle.actions.size();
  std::optional<size_t> pick;
  if (idle.selection == Selection::Sequence) {
    for (size_t k = 0; k < n && !pick; k++) {
      size_t i = (sequenceIndex_ + k) % n;
      if (allowed(idle.actions[i].motion)) pick = i;
    }
    sequenceIndex_ = pick ? (*pick + 1) % n : (sequenceIndex_ + 1) % n;
  } else {
    std::vector<size_t> choices;
    for (size_t i = 0; i < n; i++) {
      if (allowed(idle.actions[i].motion)) choices.push_back(i);
    }
    if (idle.avoidRepeat && choices.size() > 1) {
      std::vector<size_t> fresh;
      for (size_t i : choices) {
        if (idle.actions[i].motion != lastGesture_) fresh.push_back(i);
      }
      if (!fresh.empty()) choices = std::move(fresh);
    }
    float total = 0.0f;
    for (size_t i : choices) total += idle.actions[i].weight;
    float u = uniform(0, total);
    for (size_t i : choices) {
      pick = i;
      u -= idle.actions[i].weight;
      if (u < 0.0f) break;
    }
  }
  if (!pick) {
    startIdleTimer();
    return;
  }
  const Action& a = idle.actions[*pick];
  bool mirror = idle.mirror == MirrorMode::Random      ? uniform(0, 1) < 0.5f
                : idle.mirror == MirrorMode::Alternate ? alternateCount_ % 2 == 0
                                                       : false;
  if (tryStart(a.motion, false, Source::Activity, a.speed, a.intensity, mirror)) {
    lastGesture_ = a.motion;
    alternateCount_++;
    activityTimer_ = Timer::WaitingTrack;
    return;
  }
  startIdleTimer();
}

void Controller::onActivityTrackEnded(const Track& track) {
  if (track.run != run_) return;
  if (phase_ == Phase::Idle) {
    if (activityTimer_ == Timer::WaitingTrack) startIdleTimer();
    return;
  }
  if (--groupLive_ <= 0) pendingAdvance_ = true;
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
  tracks_.push_back({motion, autoBlink, source, channels, 0.0f, speed, intensity, mirror, run_});
  if (source == Source::Play) events_.push_back({EventType::Start, motion, EndReason::Finished});
  if (source == Source::Activity) {
    activityStarts_++;
    lastActivityStart_ = motion;
  }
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
  if (track.source == Source::Activity) onActivityTrackEnded(track);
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
  if (track.source == Source::Activity) onActivityTrackEnded(track);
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
  run_++;
  clearMotions();
  amplitude_[0] = amplitude_[1] = 1.0f;
  mood_ = CurrentMood{};
  breathePhase_ = floatPhase_ = 0.0f;
  blinkDue_ = uniform(3, 7);
  phase_ = Phase::Idle;
  enterActivity(Activity::None, false);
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

  const PostureValues mood = postureValues(behavior(activity_).posture);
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

  if (pendingAdvance_) advance();

  if (activityTimer_ == Timer::Counting) {
    activityDue_ -= dt;
    if (activityDue_ <= 0.0f) fireIdle();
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
