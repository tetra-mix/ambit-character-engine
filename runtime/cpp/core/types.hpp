#pragma once

#include <cstdint>
#include <glm/gtc/quaternion.hpp>
#include <glm/vec3.hpp>

namespace ace {

enum class Activity : uint8_t {
  None, Working, Searching, Creating, Payment, Thinking, NeedsInput, Ready, Paused, Error, Throttled,
};
inline constexpr int kActivityCount = 11;

enum class Motion : uint8_t {
  Breathe, Float, DoubleBlink, EyesClosed, Wink, LookAround, CuriousTilt, SlowNod, LittleHop,
  SquishAndStretch, LittleShiver, TurnToProfile,
  RockToRest, Peek, LeanCloser, ComeCloser, WatchOverhead, ReadBelow, EyeSmile, Squint, SlowToOpen,
  OneEyeAtATime, DoubleTake, LookUpAndNod, ChinDip, TakeABow, PerkLittleHop, Shimmy, Pirouette, DriftUp,
  KeyPress, LeanInToRead, MeetingListen, ThinkingInspecting, ThinkingConsideringTwoOptions, ThinkingDisagreeing,
};
inline constexpr int kMotionCount = 36;

enum class Source : uint8_t { Idle = 1, Activity = 2, Play = 3 };

enum Channel : uint8_t { Body = 0, EyeL = 1, EyeR = 2 };
inline constexpr int kChannelCount = 3;
using ChannelMask = uint8_t;
inline constexpr ChannelMask bit(Channel c) { return ChannelMask(1u << c); }

enum class PlayResult : uint8_t { Started, Unsupported, Blocked };

struct BodyOffset {
  glm::vec3 translate{0.0f};
  glm::quat rotate{1.0f, 0.0f, 0.0f, 0.0f};
  float scaleY = 1.0f;
  float grow = 1.0f;
};

struct Pose {
  glm::vec3 translate{0.0f};
  glm::quat rotate{1.0f, 0.0f, 0.0f, 0.0f};
  float scaleY = 1.0f;
  float grow = 1.0f;
  float eye[2] = {0.0f, 0.0f};
};

struct MotionConfig {
  float jumpHeight = 0.15f;
  float tiltDegrees = 16.0f;
};

struct Capabilities {
  bool eye[2] = {false, false};
};

enum class EventType : uint8_t { Start, End };
enum class EndReason : uint8_t { Finished, Cancelled };

struct Event {
  EventType type;
  Motion motion = Motion::Breathe;
  EndReason reason = EndReason::Finished;
};

}
