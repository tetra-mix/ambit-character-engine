#pragma once

#include <optional>
#include <string>
#include <vector>

#include "types.hpp"

namespace ace {

enum class GroupMode : uint8_t { Sequence, Parallel };
enum class Selection : uint8_t { Random, Sequence };
enum class MirrorMode : uint8_t { None, Random, Alternate };
enum class Posture : uint8_t { Neutral, Bowed, Attentive, Drowsy, Tired };
inline constexpr int kPostureCount = 5;

inline constexpr size_t kMaxGroupActions = 8;
inline constexpr size_t kMaxIdleActions = 32;
inline constexpr size_t kMaxBehaviorSlots = 16;
inline constexpr float kMaxInterval = 600.0f;

struct Action {
  Motion motion;
  float speed = 1.0f;
  float intensity = 1.0f;
  float weight = 1.0f;
  bool operator==(const Action&) const = default;
};

struct Group {
  GroupMode mode = GroupMode::Sequence;
  bool mirror = false;
  std::vector<Action> actions;
  bool operator==(const Group&) const = default;
};

struct Idle {
  Selection selection = Selection::Random;
  MirrorMode mirror = MirrorMode::Random;
  bool avoidRepeat = false;
  float minInterval = 0.0f;
  float maxInterval = 0.0f;
  std::vector<Action> actions;
  bool operator==(const Idle&) const = default;
};

enum class FollowMode : uint8_t { Rigid, Deform };
enum class Transition : uint8_t { Instant, Pop, Scale };

struct Placement {
  glm::vec3 position{0.0f};
  glm::quat rotation{1.0f, 0.0f, 0.0f, 0.0f};
  glm::vec3 scale{1.0f};
};

struct MaterialOverride {
  int material = -1;
  std::optional<glm::vec3> color;
  std::optional<float> opacity;
  bool operator==(const MaterialOverride&) const = default;
};

struct Dynamics {
  float frequency = 5.0f;
  float dampingRatio = 0.7f;
  float maxOffset = 0.03f;
  float maxAngle = 8.0f;
  glm::bvec3 translationAxes{true};
  glm::bvec3 rotationAxes{true};
  bool operator==(const Dynamics&) const = default;
};

struct SlotAsset {
  std::string slot;
  int asset;
  std::string anchor;
  Placement transform;
  FollowMode follow = FollowMode::Rigid;
  Transition transition = Transition::Scale;
  std::vector<MaterialOverride> materials{};
  std::optional<Dynamics> dynamics{};
};

struct BehaviorDefinition {
  Posture posture = Posture::Neutral;
  std::optional<Group> onEnter;
  std::optional<Idle> idle;
  std::optional<Group> onExit;
  std::vector<SlotAsset> accessories;
};

struct PostureValues {
  float eye = 0.0f;
  float pitch = 0.0f;
  float sink = 1.0f;
  float breathePeriod = 1.0f;
  bool floating = true;
};

PostureValues postureValues(Posture posture);
BehaviorDefinition defaultBehavior(Activity activity);
bool channelsOverlap(const Group& group);

std::vector<float> encodeBehavior(const BehaviorDefinition& definition);
bool decodeBehavior(const float* data, size_t size, BehaviorDefinition& out);
bool decodeGroup(const float* data, size_t size, std::optional<Group>& out);

}
