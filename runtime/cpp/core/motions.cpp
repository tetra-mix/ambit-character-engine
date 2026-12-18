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
      s.eye[0] = s.eye[1] = w;
      break;
    }
    case Motion::EyesClosed: {
      float w = keyframes({{0.0f, 0.0f}, {0.15f, 1.0f}, {0.85f, 1.0f}, {1.1f, 0.0f}}, t) * i;
      s.eye[0] = s.eye[1] = w;
      break;
    }
    case Motion::Wink:
      s.eye[0] = blinkBump(t / 0.55f) * i;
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
  }
  return s;
}

}
