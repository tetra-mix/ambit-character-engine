#pragma once

#include <cstdint>
#include <glm/gtc/quaternion.hpp>
#include <glm/mat4x4.hpp>
#include <glm/vec4.hpp>
#include <string>
#include <utility>
#include <vector>

#include "core/frame.hpp"
#include "core/types.hpp"

namespace ace {

inline constexpr size_t kMaxModelBytes = 256u << 20;
inline constexpr int kMaxMorphsPerPrimitive = 4;

struct Binding {
  int face;
  std::string node;
  std::string target;
};

struct AnchorSpec {
  std::string name;
  std::string node;
  glm::vec3 position{0.0f};
  glm::quat rotation{1.0f, 0.0f, 0.0f, 0.0f};
};

struct Anchor {
  std::string name;
  glm::mat4 matrix{1.0f};
};

struct Morph {
  int face;
  std::vector<float> position;
  std::vector<float> normal;
};

struct Primitive {
  glm::mat4 world{1.0f};
  std::vector<float> position;
  std::vector<float> normal;
  std::vector<float> color;
  std::vector<uint32_t> index;
  glm::vec4 baseColor{1.0f};
  float roughness = 1.0f;
  bool blend = false;
  int material = -1;
  std::vector<Morph> morphs;
  /** The name of the node, or empty. */
  std::string node;
};

/**
 * Weights for the morph targets that give a model its shape, by the name of the target. They are worked into the vertices, on
 * every node that has a target with that name. A target that an expression drives is left to the expression.
 */
using Shape = std::vector<std::pair<std::string, float>>;

struct ModelData {
  std::vector<Primitive> primitives;
  /** Of the model before any Shape, so that a character does not move or scale when its shape changes. */
  Frame frame;
  Capabilities caps;
  std::vector<Anchor> anchors;
  std::vector<std::string> materials;
  /** The names of the morph targets that a Shape can set, each once. */
  std::vector<std::string> targets;
};

enum class LoadStatus : uint8_t { Ok, InvalidModel, UnsupportedModel, InvalidConfig };

enum class WarningCode : uint8_t { BindingMissing, AnchorMissing };

struct Warning {
  WarningCode code;
  std::string message;
};

struct LoadResult {
  LoadStatus status = LoadStatus::Ok;
  std::string message;
  std::vector<Warning> warnings;
};

/** With a shape, the anchors move along with the surface near them. */
LoadResult loadModel(const uint8_t* bytes, size_t size, const std::vector<Binding>& bindings, ModelData& out,
                     const std::vector<AnchorSpec>& anchors = {}, const Shape& shape = {});

}
