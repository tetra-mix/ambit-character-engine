#include "motions.hpp"

#include <algorithm>
#include <cmath>
#include <glm/gtc/constants.hpp>
#include <initializer_list>

namespace ace {
namespace {

constexpr ChannelMask kBody = bit(Body);
constexpr ChannelMask kLeft = bit(EyeL);
constexpr ChannelMask kBoth = bit(EyeL) | bit(EyeR);
constexpr ChannelMask kAll = kBody | kBoth;
constexpr ChannelMask kBrowL = bit(BrowL);

struct Key {
  float t;
  float v;
};

float keyframes(std::initializer_list<Key> keys, float t) {
  const Key* k = keys.begin();
  if (t <= k->t) return k->v;
  for (; k + 1 != keys.end(); ++k) {
    if (t <= k[1].t) return k->v + (k[1].v - k->v) * smoothstep01((t - k->t) / (k[1].t - k->t));
  }
  return k->v;
}

glm::quat euler(float yawDeg, float pitchDeg, float rollDeg) {
  return glm::angleAxis(glm::radians(yawDeg), glm::vec3(0, 1, 0)) *
         glm::angleAxis(glm::radians(pitchDeg), glm::vec3(1, 0, 0)) *
         glm::angleAxis(glm::radians(rollDeg), glm::vec3(0, 0, 1));
}

float hopScale(float t) {
  return keyframes({{0.0f, 1.0f}, {0.18f, 0.9f}, {0.24f, 1.06f}, {0.66f, 1.0f}, {0.76f, 0.92f}, {0.86f, 1.0f}}, t);
}

float hopHeight(float t) {
  if (t <= 0.24f || t >= 0.66f) return 0.0f;
  float u = (t - 0.24f) / 0.42f;
  return 4.0f * u * (1.0f - u);
}

float wave(float t, float hz) { return std::sin(2.0f * glm::pi<float>() * hz * t); }

float hold(float t, float duration, float in, float out) {
  return keyframes({{0.0f, 0.0f}, {in, 1.0f}, {duration - out, 1.0f}, {duration, 0.0f}}, t);
}

float hill(float t, float duration) { return blinkBump(std::clamp(t / duration, 0.0f, 1.0f)); }

float sweep(float t, float duration) { return smoothstep01(t / duration); }

float pulses(float t, float period, int count) {
  if (t >= period * float(count)) return 0.0f;
  return blinkBump(std::fmod(t, period) / period);
}

}

float smoothstep01(float x) {
  x = std::clamp(x, 0.0f, 1.0f);
  return x * x * (3.0f - 2.0f * x);
}

float blinkBump(float u) { return smoothstep01(1.0f - std::abs(2.0f * u - 1.0f)); }

MotionDef motionDef(Motion motion) {
  switch (motion) {
    case Motion::Breathe:
    case Motion::Float: return {0, 0.0f};
    case Motion::DoubleBlink: return {kBoth, 0.58f};
    case Motion::EyesClosed: return {kBoth, 1.1f};
    case Motion::Wink: return {kLeft, 0.55f};
    case Motion::LookAround: return {kBody, 2.4f};
    case Motion::CuriousTilt: return {kBody, 1.4f};
    case Motion::SlowNod: return {kBody, 1.3f};
    case Motion::LittleHop: return {kBody, 0.86f};
    case Motion::SquishAndStretch: return {kBody, 0.75f};
    case Motion::LittleShiver: return {kBody, 0.45f};
    case Motion::TurnToProfile: return {kBody, 2.0f};
    case Motion::RockToRest: return {kBody, 2.4f};
    case Motion::Peek: return {kBody, 1.6f};
    case Motion::LeanCloser: return {kBody, 1.8f};
    case Motion::ComeCloser: return {kBody, 2.0f};
    case Motion::WatchOverhead: return {kBody, 2.0f};
    case Motion::ReadBelow: return {kBody, 2.6f};
    case Motion::EyeSmile: return {kAll, 1.4f, kBody};
    case Motion::Squint: return {kBoth, 1.4f};
    case Motion::SlowToOpen: return {kBoth, 1.6f};
    case Motion::OneEyeAtATime: return {kBoth, 0.9f};
    case Motion::DoubleTake: return {kBody, 1.6f};
    case Motion::LookUpAndNod: return {kBody, 1.8f};
    case Motion::ChinDip: return {kBody, 0.7f};
    case Motion::TakeABow: return {kBody, 2.0f};
    case Motion::PerkLittleHop: return {kBody, 1.1f};
    case Motion::Shimmy: return {kBody, 1.2f};
    case Motion::Pirouette: return {kBody, 1.4f};
    case Motion::DriftUp: return {kBody, 2.4f};
    case Motion::KeyPress: return {kBody, 1.2f};
    case Motion::LeanInToRead: return {kBody, 2.4f};
    case Motion::MeetingListen: return {kBody, 3.0f};
    case Motion::ThinkingInspecting: return {kAll, 2.2f, kBody};
    case Motion::ThinkingConsideringTwoOptions: return {kBody, 2.8f};
    case Motion::ThinkingDisagreeing: return {kAll, 1.2f, kBody};
    case Motion::RaiseABrow: return {kBrowL, 1.2f, 0};
    case Motion::Wave: return {kBody, 1.8f};
    case Motion::Backflip: return {kBody, 1.5f};
    case Motion::BarrelRoll: return {kBody, 1.4f};
    case Motion::TraceATriangle: return {kBody, 2.4f};
    case Motion::LowSweep: return {kBody, 1.8f};
    case Motion::BankAtTheEdge: return {kBody, 1.6f};
    case Motion::Unfold: return {kBody, 1.5f};
    case Motion::BlossieLookAround: return {kBody, 2.6f};
    case Motion::StudyFindTheMiddle: return {kBody, 2.4f};
    case Motion::StudyFactorDown: return {kBody, 2.1f};
    case Motion::StudyOddOneLeft: return {kBody | kLeft, 1.8f, kBody};
    case Motion::WorkCountThrough: return {kBody, 2.0f};
    case Motion::WorkProofTwoColumns: return {kBody, 2.8f};
    case Motion::WorkWorkTheEraser: return {kBody, 1.6f};
    case Motion::WorkUnderline: return {kBody, 1.6f};
    case Motion::PulseTwoTicksAndAHold: return {kBody, 1.6f};
    case Motion::BusyTwoLaneDash: return {kBody, 2.0f};
    case Motion::BusyAugerWalk: return {kBody, 2.4f};
  }
  return {0, 0.0f};
}

bool isBase(Motion motion) { return motion == Motion::Breathe || motion == Motion::Float; }

MotionSample sampleMotion(Motion motion, float t, float intensity, bool mirror, const MotionConfig& config) {
  MotionSample s;
  const float sign = mirror ? -1.0f : 1.0f;
  const float i = intensity;
  auto stretch = [i](float v) { return 1.0f + (v - 1.0f) * i; };
  switch (motion) {
    case Motion::Breathe:
    case Motion::Float:
      break;
    case Motion::DoubleBlink: {
      float w = blinkBump(std::fmod(t, 0.29f) / 0.29f) * i;
      if (t >= 0.58f) w = 0.0f;
      s.face[0] = s.face[1] = w;
      break;
    }
    case Motion::EyesClosed: {
      float w = keyframes({{0.0f, 0.0f}, {0.15f, 1.0f}, {0.85f, 1.0f}, {1.1f, 0.0f}}, t) * i;
      s.face[0] = s.face[1] = w;
      break;
    }
    case Motion::Wink:
      s.face[0] = blinkBump(t / 0.55f) * i;
      break;
    case Motion::LookAround: {
      float yaw = keyframes({{0.0f, 0.0f}, {0.5f, 22.0f}, {0.9f, 22.0f}, {1.5f, -22.0f}, {1.9f, -22.0f}, {2.4f, 0.0f}}, t);
      s.body.rotate = euler(sign * yaw * i, 0, 0);
      break;
    }
    case Motion::CuriousTilt: {
      float roll = keyframes({{0.0f, 0.0f}, {0.4f, 1.0f}, {0.9f, 1.0f}, {1.4f, 0.0f}}, t) * config.tiltDegrees;
      s.body.rotate = euler(0, 0, roll * i);
      break;
    }
    case Motion::SlowNod: {
      float pitch = keyframes({{0.0f, 0.0f}, {0.45f, 12.0f}, {0.75f, 12.0f}, {1.3f, 0.0f}}, t);
      s.body.rotate = euler(0, pitch * i, 0);
      break;
    }
    case Motion::LittleHop:
      s.body.scaleY = stretch(hopScale(t));
      s.body.translate.y = hopHeight(t) * config.jumpHeight * i;
      break;
    case Motion::SquishAndStretch:
      s.body.scaleY = stretch(keyframes({{0.0f, 1.0f}, {0.25f, 0.85f}, {0.5f, 1.1f}, {0.75f, 1.0f}}, t));
      break;
    case Motion::LittleShiver: {
      float decay = std::pow(std::max(0.0f, 1.0f - t / 0.45f), 2.0f);
      float w = 2.0f * glm::pi<float>() * 8.0f * t;
      s.body.translate.x = 0.02f * std::sin(w) * decay * i;
      s.body.rotate = euler(0, 0, -3.0f * std::sin(w) * decay * i);
      break;
    }
    case Motion::TurnToProfile: {
      float yaw = keyframes({{0.0f, 0.0f}, {0.6f, 90.0f}, {1.4f, 90.0f}, {2.0f, 0.0f}}, t);
      s.body.rotate = euler(yaw * i, 0, 0);
      break;
    }
    case Motion::RockToRest: {
      float decay = std::pow(std::max(0.0f, 1.0f - t / 2.4f), 2.0f);
      s.body.rotate = euler(0, 0, sign * 8.0f * wave(t, 1.1f) * decay * i);
      break;
    }
    case Motion::Peek: {
      float h = hold(t, 1.6f, 0.35f, 0.5f) * i;
      s.body.rotate = euler(sign * 18.0f * h, 0, sign * -10.0f * h);
      s.body.translate.x = sign * 0.06f * h;
      break;
    }
    case Motion::LeanCloser: {
      float h = hold(t, 1.8f, 0.5f, 0.5f) * i;
      s.body.rotate = euler(0, 10.0f * h, 0);
      s.body.grow = 1.0f + 0.04f * h;
      break;
    }
    case Motion::ComeCloser: {
      float h = hold(t, 2.0f, 0.6f, 0.6f) * i;
      s.body.rotate = euler(0, -4.0f * h, 0);
      s.body.grow = 1.0f + (kMaxGrow - 1.0f) * h;
      break;
    }
    case Motion::WatchOverhead: {
      float h = hold(t, 2.0f, 0.5f, 0.6f) * i;
      float drift = keyframes({{0.5f, 0.0f}, {0.95f, 8.0f}, {1.4f, -8.0f}, {2.0f, 0.0f}}, t);
      s.body.rotate = euler(sign * drift * i, -18.0f * h, 0);
      break;
    }
    case Motion::ReadBelow: {
      float h = hold(t, 2.6f, 0.4f, 0.5f) * i;
      float scan = keyframes({{0.4f, -10.0f}, {1.1f, 10.0f}, {1.25f, -10.0f}, {2.1f, 10.0f}, {2.6f, 0.0f}}, t) * h;
      s.body.rotate = euler(sign * scan, 14.0f * h, 0);
      break;
    }
    case Motion::EyeSmile: {
      float h = hold(t, 1.4f, 0.25f, 0.35f) * i;
      s.face[0] = s.face[1] = 0.55f * h;
      s.body.rotate = euler(0, -3.0f * h, sign * 4.0f * h);
      s.body.scaleY = 1.0f + 0.02f * h;
      break;
    }
    case Motion::Squint: {
      float h = hold(t, 1.4f, 0.2f, 0.3f) * i;
      s.face[0] = s.face[1] = 0.5f * h;
      break;
    }
    case Motion::SlowToOpen: {
      float w = keyframes({{0.0f, 0.0f}, {0.12f, 1.0f}, {0.42f, 1.0f}, {1.6f, 0.0f}}, t) * i;
      s.face[0] = s.face[1] = w;
      break;
    }
    case Motion::OneEyeAtATime:
      s.face[mirror ? 1 : 0] = (t < 0.4f ? blinkBump(t / 0.4f) : 0.0f) * i;
      s.face[mirror ? 0 : 1] = (t > 0.45f && t < 0.85f ? blinkBump((t - 0.45f) / 0.4f) : 0.0f) * i;
      break;
    case Motion::DoubleTake: {
      float yaw = keyframes({{0.0f, 0.0f}, {0.3f, 25.0f}, {0.55f, 0.0f}, {0.7f, 0.0f}, {0.8f, 35.0f}, {1.2f, 35.0f}, {1.6f, 0.0f}}, t);
      s.body.rotate = euler(sign * yaw * i, 0, 0);
      break;
    }
    case Motion::LookUpAndNod: {
      float pitch = keyframes({{0.0f, 0.0f}, {0.45f, -14.0f}, {0.75f, -14.0f}, {1.05f, 8.0f}, {1.3f, 0.0f}, {1.5f, 6.0f}, {1.8f, 0.0f}}, t);
      s.body.rotate = euler(0, pitch * i, 0);
      break;
    }
    case Motion::ChinDip:
      s.body.rotate = euler(0, keyframes({{0.0f, 0.0f}, {0.25f, 8.0f}, {0.7f, 0.0f}}, t) * i, 0);
      break;
    case Motion::TakeABow: {
      float h = hold(t, 2.0f, 0.6f, 0.8f) * i;
      s.body.rotate = euler(0, 28.0f * h, 0);
      s.body.translate.y = -0.02f * h;
      break;
    }
    case Motion::PerkLittleHop: {
      float u = t < 0.55f ? t : t - 0.55f;
      float local = u * 0.86f / 0.55f;
      s.body.scaleY = stretch(hopScale(local));
      s.body.translate.y = hopHeight(local) * config.jumpHeight * 0.6f * i;
      break;
    }
    case Motion::Shimmy: {
      float env = blinkBump(t / 1.2f) * i;
      s.body.rotate = euler(0, 0, sign * 6.0f * wave(t, 3.3f) * env);
      s.body.translate.x = sign * 0.015f * wave(t, 3.3f) * env;
      break;
    }
    case Motion::Pirouette: {
      s.body.rotate = euler(sign * 360.0f * smoothstep01(t / 1.4f), 0, 0);
      s.body.translate.y = 0.04f * blinkBump(t / 1.4f) * i;
      break;
    }
    case Motion::DriftUp: {
      float h = hold(t, 2.4f, 1.0f, 1.0f) * i;
      s.body.translate.y = 0.08f * h;
      break;
    }
    case Motion::KeyPress: {
      float tap = blinkBump(std::fmod(t, 0.3f) / 0.3f);
      s.body.rotate = euler(0, 6.0f * tap * i, 0);
      s.body.scaleY = 1.0f - 0.02f * tap * i;
      break;
    }
    case Motion::LeanInToRead: {
      float h = hold(t, 2.4f, 0.5f, 0.5f) * i;
      float scan = keyframes({{0.5f, -6.0f}, {1.2f, 6.0f}, {1.9f, -6.0f}, {2.4f, 0.0f}}, t) * h;
      s.body.rotate = euler(sign * scan, 12.0f * h, 0);
      s.body.grow = 1.0f + 0.05f * h;
      break;
    }
    case Motion::MeetingListen: {
      float h = hold(t, 3.0f, 0.5f, 0.6f) * i;
      float nod = keyframes({{0.6f, 0.0f}, {1.0f, 6.0f}, {1.4f, 0.0f}, {1.9f, 6.0f}, {2.3f, 0.0f}}, t);
      s.body.rotate = euler(0, nod * i, sign * 5.0f * h);
      break;
    }
    case Motion::ThinkingInspecting: {
      float h = hold(t, 2.2f, 0.45f, 0.5f) * i;
      s.body.rotate = euler(0, 6.0f * h, sign * 10.0f * h);
      s.body.grow = 1.0f + 0.05f * h;
      s.face[0] = s.face[1] = 0.45f * h;
      break;
    }
    case Motion::ThinkingConsideringTwoOptions: {
      float yaw = keyframes({{0.0f, 0.0f}, {0.4f, 20.0f}, {1.0f, 20.0f}, {1.5f, -20.0f}, {2.2f, -20.0f}, {2.8f, 0.0f}}, t);
      s.body.rotate = euler(sign * yaw * i, 0, sign * yaw * 0.3f * i);
      break;
    }
    case Motion::ThinkingDisagreeing: {
      float env = blinkBump(t / 1.2f) * i;
      s.body.rotate = euler(12.0f * wave(t, 2.5f) * env, 0, 0);
      s.face[0] = s.face[1] = 0.3f * env;
      break;
    }    case Motion::RaiseABrow:
      s.face[mirror ? 3 : 2] = keyframes({{0.0f, 0.0f}, {0.25f, 0.8f}, {0.85f, 0.8f}, {1.2f, 0.0f}}, t) * i;
      break;
    case Motion::Wave:
      s.body.rotate = euler(0, 0, sign * 9.0f * wave(t, 2.0f) * hill(t, 1.8f) * i);
      break;
    case Motion::Backflip:
      s.body.rotate = euler(0, -360.0f * sweep(t, 1.5f), 0);
      s.body.translate.y = config.jumpHeight * hill(t, 1.5f) * i;
      s.body.scaleY = stretch(keyframes({{1.25f, 1.0f}, {1.4f, 0.92f}, {1.5f, 1.0f}}, t));
      break;
    case Motion::BarrelRoll:
      s.body.rotate = euler(0, 0, sign * 360.0f * sweep(t, 1.4f));
      s.body.translate.y = 0.4f * config.jumpHeight * hill(t, 1.4f) * i;
      break;
    case Motion::TraceATriangle:
      s.body.translate.x = sign * keyframes({{0.0f, 0.0f}, {0.6f, -0.06f}, {1.2f, 0.0f}, {1.8f, 0.06f}, {2.4f, 0.0f}}, t) * i;
      s.body.translate.y = keyframes({{0.0f, 0.0f}, {0.6f, 0.03f}, {1.2f, 0.10f}, {1.8f, 0.03f}, {2.4f, 0.0f}}, t) * i;
      break;
    case Motion::LowSweep: {
      float h = hold(t, 1.8f, 0.3f, 0.4f) * i;
      s.body.translate.x = sign * (-0.08f + 0.16f * sweep(t, 1.8f)) * h;
      s.body.rotate = euler(0, 12.0f * h, 0);
      break;
    }
    case Motion::BankAtTheEdge: {
      float h = hold(t, 1.6f, 0.4f, 0.4f) * i;
      s.body.translate.x = sign * 0.08f * h;
      s.body.rotate = euler(0, 0, sign * -18.0f * h);
      break;
    }
    case Motion::Unfold:
      s.body.scaleY = stretch(keyframes({{0.0f, 1.0f}, {0.3f, 0.84f}, {1.2f, 1.1f}, {1.5f, 1.0f}}, t));
      break;
    case Motion::BlossieLookAround: {
      float yaw = keyframes({{0.0f, 0.0f}, {0.5f, -18.0f}, {1.2f, 18.0f}, {1.8f, -8.0f}, {2.2f, -8.0f}, {2.6f, 0.0f}}, t);
      s.body.rotate = euler(sign * yaw * i, -5.0f * hold(t, 2.6f, 0.3f, 0.4f) * i, 0);
      break;
    }
    case Motion::StudyFindTheMiddle: {
      float yaw = keyframes({{0.0f, 0.0f}, {0.6f, -18.0f}, {1.3f, 18.0f}, {1.8f, 0.0f}}, t);
      float pitch = keyframes({{1.6f, 0.0f}, {1.85f, 8.0f}, {2.15f, 8.0f}, {2.4f, 0.0f}}, t);
      s.body.rotate = euler(sign * yaw * i, pitch * i, 0);
      break;
    }
    case Motion::StudyFactorDown: {
      float pitch = keyframes({{0.0f, 0.0f}, {0.25f, 5.0f}, {0.5f, 5.0f}, {0.75f, 10.0f}, {1.0f, 10.0f},
                               {1.25f, 15.0f}, {1.5f, 15.0f}, {2.1f, 0.0f}}, t);
      s.body.rotate = euler(0, pitch * i, 0);
      break;
    }
    case Motion::StudyOddOneLeft: {
      float h = hold(t, 1.8f, 0.3f, 0.4f) * i;
      s.body.rotate = euler(sign * -20.0f * h, 0, sign * 8.0f * h);
      s.face[mirror ? 1 : 0] = 0.35f * h;
      break;
    }
    case Motion::WorkCountThrough:
      s.body.rotate = euler(0, 7.0f * pulses(t, 0.4f, 4) * i, 0);
      break;
    case Motion::WorkProofTwoColumns: {
      float yaw = keyframes({{0.0f, 0.0f}, {0.3f, -15.0f}, {0.6f, -15.0f}, {0.9f, 15.0f}, {1.2f, 15.0f}, {1.5f, -15.0f},
                             {1.8f, -15.0f}, {2.1f, 15.0f}, {2.45f, 15.0f}, {2.8f, 0.0f}}, t);
      s.body.rotate = euler(sign * yaw * i, 8.0f * hold(t, 2.8f, 0.4f, 0.4f) * i, 0);
      break;
    }
    case Motion::WorkWorkTheEraser: {
      float h = hill(t, 1.6f) * i;
      s.body.translate.x = sign * 0.035f * wave(t, 3.0f) * h;
      s.body.rotate = euler(0, 10.0f * h, 0);
      break;
    }
    case Motion::WorkUnderline: {
      float h = hold(t, 1.6f, 0.3f, 0.3f) * i;
      s.body.translate.x = sign * (-0.07f + 0.14f * sweep(t, 1.6f)) * h;
      s.body.rotate = euler(0, 10.0f * h, 0);
      break;
    }
    case Motion::PulseTwoTicksAndAHold: {
      float g = t < 0.6f ? pulses(t, 0.3f, 2) : keyframes({{0.6f, 0.0f}, {0.7f, 1.0f}, {1.2f, 1.0f}, {1.6f, 0.0f}}, t);
      s.body.scaleY = 1.0f + 0.045f * g * i;
      break;
    }
    case Motion::BusyTwoLaneDash: {
      constexpr float lanes[] = {0.0f, 0.09f, -0.09f, 0.09f, 0.0f};
      int k = std::clamp(int(t / 0.5f), 0, 3);
      float u = std::clamp(t / 0.5f - float(k), 0.0f, 1.0f);
      float from = lanes[k], to = lanes[k + 1];
      float lean = 4.0f * u * (1.0f - u);
      s.body.translate.x = sign * (from + (to - from) * smoothstep01(u)) * i;
      s.body.rotate = euler(0, 0, sign * (to > from ? -10.0f : 10.0f) * lean * i);
      break;
    }
    case Motion::BusyAugerWalk:
      s.body.rotate = euler(sign * 360.0f * sweep(t, 2.4f), 0, 0);
      s.body.translate.x = sign * 0.05f * std::sin(2.0f * glm::pi<float>() * t / 2.4f) * i;
      s.body.translate.y = 0.04f * hill(t, 2.4f) * i;
      break;
  }
  return s;
}

}
