#include "controller.hpp"

#include <algorithm>
#include <cmath>
#include <glm/gtc/constants.hpp>
#include <utility>

namespace ace {
namespace {

constexpr float kBodyBlend = 0.12f;
constexpr float kFaceBlend = 0.04f;
constexpr float kAmplitudeRamp = 0.5f;
constexpr float kMoodRate = 6.0f;
constexpr float kPointerSmoothing = 0.10f;
constexpr float kFacingRate = 8.0f;  // After 0.6 seconds, 95% of a turn is done.

float blendDuration(int channel) { return channel == Body ? kBodyBlend : kFaceBlend; }

float logMix(float from, float to, float a) { return std::exp(std::log(from) + (std::log(to) - std::log(from)) * a); }

float ramp(float from, float to, float dt) {
  return from + std::clamp(to - from, -dt / kAmplitudeRamp, dt / kAmplitudeRamp);
}

}

Controller::Controller(uint64_t seed) : rng_(seed) {
  for (int a = 0; a < kActivityCount; a++) defaults_[a] = defaultBehavior(Activity(a));
  blinkDue_ = nextBlink();
  enterActivity(Activity::None, false);
}

float Controller::uniform(float lo, float hi) {
  float u = float(rng_() >> 40) * (1.0f / 16777216.0f);
  return lo + (hi - lo) * u;
}

float Controller::nextBlink() { return uniform(3, 7) / profile_.blinkFrequency; }

bool Controller::supports(Motion motion) const {
  if (motion == Motion::RaiseABrow) return caps_.face[2] || caps_.face[3];
  ChannelMask c = motionDef(motion).required;
  for (int f = 0; f < kFaceCount; f++) {
    if ((c & bit(faceChannel(f))) && !caps_.face[f]) return false;
  }
  return true;
}

std::vector<Event> Controller::takeEvents() { return std::exchange(events_, {}); }

void Controller::setModel(Capabilities caps, MotionConfig config) {
  caps_ = caps;
  config_ = config;
  clearMotions();
  activityGroup_ = GroupRun{std::nullopt, 0, 0, false, false, ++runs_};
  interaction_ = GroupRun{std::nullopt, 0, 0, false, false, ++runs_};
  phase_ = Phase::Idle;
  startIdleTimer();
}

void Controller::clearMotions() {
  while (!tracks_.empty()) cancelTrack(tracks_.size() - 1, true);
  for (auto& l : lock_) l = std::nullopt;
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

std::vector<SlotAsset> Controller::behaviorSlots() const {
  std::vector<SlotAsset> out;
  for (const auto& o : overrides_) {
    if (!o) continue;
    for (const SlotAsset& s : o->accessories) {
      if (s.asset > 0) out.push_back(s);
    }
  }
  return out;
}

void Controller::setActivity(Activity activity) {
  if (activity == activity_) return;
  enterActivity(activity, true);
}

void Controller::setBehavior(Activity activity, std::optional<BehaviorDefinition> definition) {
  const BehaviorDefinition before = behavior(activity);
  overrides_[int(activity)] = std::move(definition);
  if (activity != activity_) return;
  const BehaviorDefinition& after = behavior(activity);
  if (before.onEnter == after.onEnter && before.idle == after.idle && before.onExit == after.onExit) {
    accessoriesVersion_++;
  } else {
    reloadBehavior();
  }
}

void Controller::setProfile(const Profile& profile) {
  if (activityTimer_ == Timer::Counting) activityDue_ *= profile_.idleFrequency / profile.idleFrequency;
  blinkDue_ *= profile_.blinkFrequency / profile.blinkFrequency;
  profile_ = profile;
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
  activityGroup_.run = ++runs_;
  cancelWhere([](const Track& t) { return t.source == Source::Activity; });
  activity_ = activity;
  applyBehaviorState();
  beginGroup(Phase::Exit, exit);
  advance();
}

void Controller::reloadBehavior() {
  activityTimer_ = Timer::Off;
  activityGroup_ = GroupRun{std::nullopt, 0, 0, false, false, ++runs_};
  cancelWhere([](const Track& t) { return t.source == Source::Activity; });
  applyBehaviorState();
  phase_ = Phase::Idle;
  startIdleTimer();
}

bool Controller::allowed(Motion motion) const {
  return supports(motion) && !(reduced_ && (motionDef(motion).channels & bit(Body)));
}

void Controller::beginGroup(Phase phase, const std::optional<Group>& group) {
  phase_ = phase;
  activityGroup_ = GroupRun{group, 0, 0, false, false, ++runs_};
}

bool Controller::stepGroup(GroupRun& g, Source source) {
  g.pending = false;
  if (!g.group) return false;
  const Group& group = *g.group;
  if (group.mode == GroupMode::Sequence) {
    while (g.next < group.actions.size()) {
      const Action& a = group.actions[g.next++];
      if (allowed(a.motion) && tryStart(a.motion, false, source, a.speed, a.intensity, group.mirror, g.run)) {
        g.live = 1;
        return true;
      }
    }
    return false;
  }
  if (g.started) return false;
  g.started = true;
  for (const Action& a : group.actions) {
    if (allowed(a.motion) && tryStart(a.motion, false, source, a.speed, a.intensity, group.mirror, g.run)) g.live++;
  }
  return g.live > 0;
}

void Controller::advance() {
  activityGroup_.pending = false;
  for (;;) {
    if (phase_ == Phase::Idle) return;
    if (stepGroup(activityGroup_, Source::Activity)) return;
    if (phase_ == Phase::Exit) {
      beginGroup(Phase::Enter, behavior(activity_).onEnter);
      continue;
    }
    phase_ = Phase::Idle;
    activityGroup_.group.reset();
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
  activityDue_ = uniform(idle->minInterval, idle->maxInterval) / profile_.idleFrequency;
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
  if (tryStart(a.motion, false, Source::Activity, a.speed, a.intensity, mirror, activityGroup_.run)) {
    lastGesture_ = a.motion;
    alternateCount_++;
    activityTimer_ = Timer::WaitingTrack;
    return;
  }
  startIdleTimer();
}

void Controller::trackEnded(const Track& track) {
  if (track.source == Source::Interaction) {
    if (track.run == interaction_.run && --interaction_.live <= 0) interaction_.pending = true;
    return;
  }
  if (track.source != Source::Activity || track.run != activityGroup_.run) return;
  if (phase_ == Phase::Idle) {
    if (activityTimer_ == Timer::WaitingTrack) startIdleTimer();
    return;
  }
  if (--activityGroup_.live <= 0) activityGroup_.pending = true;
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
  return tryStart(motion, false, Source::Play, speed, intensity, false, 0) ? PlayResult::Started : PlayResult::Blocked;
}

bool Controller::interact(const std::optional<Group>& group) {
  if (!clockRuns()) return false;
  interaction_.run = ++runs_;
  cancelWhere([](const Track& t) { return t.source == Source::Interaction; });
  interaction_ = GroupRun{group, 0, 0, false, false, interaction_.run};
  return stepGroup(interaction_, Source::Interaction);
}

void Controller::setPointer(float yaw, float pitch) {
  pointerTarget_[0] = yaw;
  pointerTarget_[1] = pitch;
}

void Controller::setFacing(float yaw, float pitch) {
  facing_[0].target = yaw;
  facing_[1].target = pitch;
  if (!updated_ || reduced_) {
    for (Turn& f : facing_) f = {f.target, f.target, 0.0f};
  }
}

bool Controller::tryStart(Motion motion, bool autoBlink, Source source, float speed, float intensity, bool mirror,
                          uint32_t run) {
  if (!autoBlink && !supports(motion)) return false;
  const MotionDef def = motionDef(motion);
  ChannelMask channels = autoBlink ? ChannelMask(bit(EyeL) | bit(EyeR)) : def.channels;
  ChannelMask required = def.required;
  if (motion == Motion::RaiseABrow && !autoBlink) {
    int brow = mirror ? 3 : 2;
    if (!caps_.face[brow]) brow = 5 - brow;
    mirror = brow == 3;
    channels = required = bit(faceChannel(brow));
  }
  for (int f = 0; f < kFaceCount; f++) {
    ChannelMask face = bit(faceChannel(f));
    bool optional = !autoBlink && !(required & face);
    if (optional && (!caps_.face[f] || lock_[f])) channels &= ChannelMask(~face);
  }
  for (int f = 0; f < kFaceCount; f++) {
    if ((channels & bit(faceChannel(f))) && lock_[f]) return false;
  }
  for (const Track& t : tracks_) {
    if ((t.channels & channels) && t.source > source) return false;
  }
  for (size_t i = tracks_.size(); i-- > 0;) {
    if (tracks_[i].channels & channels) cancelTrack(i, false);
  }
  if (!autoBlink) {
    speed = std::clamp(speed * profile_.speed, 0.25f, 3.0f);
    intensity = std::clamp(intensity * profile_.intensity, 0.0f, 1.0f);
  }
  tracks_.push_back({motion, autoBlink, source, channels, 0.0f, speed, intensity, mirror, run});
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
        blend_.from.face[c - 1] = now.face[c - 1];
      }
      blend_.remaining[c] = blendDuration(c);
    }
  } else {
    for (float& r : blend_.remaining) r = 0;
  }
  tracks_.erase(tracks_.begin() + index);
  if (track.source == Source::Play) events_.push_back({EventType::End, track.motion, EndReason::Cancelled});
  trackEnded(track);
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
  trackEnded(track);
}

bool Controller::setExpression(int face, std::optional<float> weight) {
  if (!caps_.face[face]) return false;
  Channel channel = faceChannel(face);
  if (weight) {
    for (size_t i = tracks_.size(); i-- > 0;) {
      if (tracks_[i].channels & bit(channel)) cancelTrack(i, false);
    }
    lock_[face] = *weight;
    return true;
  }
  if (lock_[face]) {
    blend_.from.face[face] = *lock_[face];
    blend_.remaining[channel] = clockRuns() ? kFaceBlend : 0.0f;
    lock_[face] = std::nullopt;
  }
  return true;
}

void Controller::stop() {
  clearMotions();
  amplitude_[0] = amplitude_[1] = 1.0f;
  tempo_[0] = tempo_[1] = 1.0f;
  mood_ = CurrentMood{};
  breathePhase_ = floatPhase_ = 0.0f;
  blinkDue_ = nextBlink();
  interaction_ = GroupRun{std::nullopt, 0, 0, false, false, ++runs_};
  for (int i = 0; i < 2; i++) pointerTarget_[i] = pointer_[i] = 0.0f;
  pointerWeight_ = 1.0f;
  phase_ = Phase::Idle;
  enterActivity(Activity::None, false);
}

void Controller::setHalted(bool halted) { halted_ = halted; }

void Controller::setReducedMotion(bool reduced) {
  reduced_ = reduced;
  if (reduced) {
    for (Turn& f : facing_) f = {f.target, f.target, 0.0f};
    cancelWhere([](const Track& t) {
      return (t.source == Source::Activity || t.source == Source::Interaction) && (t.channels & bit(Body)) != 0;
    });
  }
}

bool Controller::bodyClaimed() const {
  for (const Track& t : tracks_) {
    if ((t.channels & bit(Body)) && (t.source == Source::Play || t.source == Source::Interaction)) return true;
  }
  return false;
}

void Controller::update(float dt) {
  if (!clockRuns() || dt <= 0.0f) return;
  updated_ = true;

  const PostureValues mood = postureValues(behavior(activity_).posture);
  float follow = std::min(1.0f, dt * kMoodRate);
  mood_.eye += (mood.eye - mood_.eye) * follow;
  mood_.pitch += (mood.pitch - mood_.pitch) * follow;
  mood_.sink += (mood.sink - mood_.sink) * follow;
  for (int i = 0; i < 2; i++) tempo_[i] = ramp(tempo_[i], std::clamp(baseSpeed_[i] * profile_.speed, 0.25f, 3.0f), dt);
  float breathePeriod = kBreathePeriod * mood.breathePeriod;
  breathePhase_ = std::fmod(breathePhase_ + dt * tempo_[0] / breathePeriod, 1.0f);
  floatPhase_ = std::fmod(floatPhase_ + dt * tempo_[1] / kFloatPeriod, 1.0f);
  bool floating = mood.floating && !reduced_;
  const float target[2] = {baseIntensity_[0], floating ? baseIntensity_[1] : 0.0f};
  for (int i = 0; i < 2; i++) amplitude_[i] = ramp(amplitude_[i], std::clamp(target[i] * profile_.intensity, 0.0f, 1.0f), dt);

  float a = 1.0f - std::exp(-dt / kPointerSmoothing);
  for (int i = 0; i < 2; i++) pointer_[i] += ((reduced_ ? 0.0f : pointerTarget_[i]) - pointer_[i]) * a;
  pointerWeight_ = std::clamp(pointerWeight_ + (bodyClaimed() ? -dt : dt) / kBodyBlend, 0.0f, 1.0f);

  // A critically damped spring, solved exactly, so that the length of the steps does not matter.
  const float decay = std::exp(-kFacingRate * dt);
  for (Turn& f : facing_) {
    const float away = f.angle - f.target, pull = f.speed + kFacingRate * away;
    f.angle = f.target + (away + pull * dt) * decay;
    f.speed = (f.speed - kFacingRate * pull * dt) * decay;
  }

  for (float& r : blend_.remaining) r = std::max(0.0f, r - dt);

  for (size_t i = tracks_.size(); i-- > 0;) {
    Track& t = tracks_[i];
    t.t += dt * t.speed;
    float duration = t.autoBlink ? kAutoBlinkDuration : motionDef(t.motion).duration;
    if (t.t >= duration) finishTrack(i);
  }

  if (activityGroup_.pending) advance();
  if (interaction_.pending && !stepGroup(interaction_, Source::Interaction)) interaction_.group.reset();

  if (activityTimer_ == Timer::Counting) {
    activityDue_ -= dt;
    if (activityDue_ <= 0.0f) fireIdle();
  }

  if (caps_.face[0] && caps_.face[1]) {
    blinkDue_ -= dt;
    if (blinkDue_ <= 0.0f) {
      bool started = tryStart(Motion::DoubleBlink, true, Source::Idle, 1, 1, false, 0);
      blinkDue_ = (started ? kAutoBlinkDuration : 0.0f) + nextBlink();
    }
  }
}

MotionSample Controller::channels() const {
  MotionSample out;
  for (const Track& t : tracks_) {
    if (t.autoBlink) {
      float w = blinkBump(std::min(t.t / kAutoBlinkDuration, 1.0f)) * t.intensity;
      out.face[0] = out.face[1] = w;
      continue;
    }
    MotionSample s = sampleMotion(t.motion, std::min(t.t, motionDef(t.motion).duration), t.intensity, t.mirror, config_);
    if (t.channels & bit(Body)) out.body = s.body;
    for (int f = 0; f < kFaceCount; f++) {
      if (t.channels & bit(faceChannel(f))) out.face[f] = s.face[f];
    }
  }
  if (blend_.remaining[Body] > 0) {
    float a = smoothstep01(1.0f - blend_.remaining[Body] / kBodyBlend);
    const BodyOffset& f = blend_.from.body;
    out.body.translate = glm::mix(f.translate, out.body.translate, a);
    out.body.rotate = glm::slerp(f.rotate, out.body.rotate, a);
    out.body.scaleY = logMix(f.scaleY, out.body.scaleY, a);
    out.body.grow = logMix(f.grow, out.body.grow, a);
  }
  for (int f = 0; f < kFaceCount; f++) {
    float r = blend_.remaining[faceChannel(f)];
    if (r > 0) {
      float a = smoothstep01(1.0f - r / kFaceBlend);
      out.face[f] = blend_.from.face[f] + (out.face[f] - blend_.from.face[f]) * a;
    }
  }
  return out;
}

Pose Controller::pose() const {
  MotionSample s = channels();
  const float tau = glm::two_pi<float>();
  float breathe = 1.0f + kBreatheStretch * amplitude_[0] * (1.0f - std::cos(tau * breathePhase_)) * 0.5f;
  float lift = kFloatHeight * amplitude_[1] * std::sin(tau * floatPhase_);
  auto turned = [](float yaw, float pitch) {
    return glm::angleAxis(glm::radians(yaw), glm::vec3(0, 1, 0)) * glm::angleAxis(glm::radians(pitch), glm::vec3(1, 0, 0));
  };
  const glm::quat facing = turned(facing_[0].angle, facing_[1].angle);
  const glm::quat look = turned(pointer_[0] * pointerWeight_, pointer_[1] * pointerWeight_);
  Pose p;
  p.translate = s.body.translate + glm::vec3(0, lift, 0);
  p.rotate = facing * look * s.body.rotate * glm::angleAxis(glm::radians(mood_.pitch), glm::vec3(1, 0, 0));
  p.scaleY = s.body.scaleY * breathe * mood_.sink;
  p.grow = s.body.grow;
  for (int f = 0; f < kFaceCount; f++) {
    if (lock_[f]) p.face[f] = *lock_[f];
    else if (f < 2) p.face[f] = mood_.eye + (1.0f - mood_.eye) * s.face[f];
    else p.face[f] = s.face[f];
  }
  return p;
}

}
