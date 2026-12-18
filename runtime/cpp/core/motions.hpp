#pragma once

#include "types.hpp"

namespace ace {

struct MotionDef {
  ChannelMask channels;
  float duration;
  ChannelMask required = channels;
};

struct MotionSample {
  BodyOffset body;
  float face[kFaceCount] = {0.0f, 0.0f, 0.0f, 0.0f};
};

inline constexpr float kBreathePeriod = 3.6f;
inline constexpr float kFloatPeriod = 4.8f;
inline constexpr float kBreatheStretch = 0.017f;
inline constexpr float kFloatHeight = 0.015f;
inline constexpr float kAutoBlinkDuration = 0.25f;
inline constexpr float kMaxGrow = 1.08f;

MotionDef motionDef(Motion motion);
bool isBase(Motion motion);

MotionSample sampleMotion(Motion motion, float t, float intensity, bool mirror, const MotionConfig& config);
float blinkBump(float u);
float smoothstep01(float x);

}
