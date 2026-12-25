#pragma once

#include <cstdint>
#include <glm/gtc/quaternion.hpp>
#include <glm/mat4x4.hpp>
#include <glm/vec4.hpp>
#include <memory>
#include <string>
#include <utility>
#include <vector>

#include "core/frame.hpp"
#include "core/types.hpp"

namespace ace {

inline constexpr size_t kMaxModelBytes = 256u << 20;
inline constexpr int kMaxMorphsPerPrimitive = 4;

/** The standard expressions and those a character adds. Motions only know the first kFaceCount. */
inline constexpr int kMaxExpressions = 32;

struct Binding {
  /** The number of an expression: below kFaceCount a standard one, from there on one of the character's own. */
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
  /** As in Binding. */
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
  /** A bit for every expression that drives something, the standard ones included. */
  uint32_t expressions = 0;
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

struct ModelDocument;

/**
 * A parsed GLB. It never changes, and copies share it. One asset can be bound as often as needed, for another shape or for
 * other expressions, and each time the result is worked out from the vertices of the file.
 */
class ModelAsset {
 public:
  explicit operator bool() const { return document_ != nullptr; }

 private:
  friend LoadResult parseModel(std::shared_ptr<const uint8_t> bytes, size_t size, ModelAsset& out);
  friend LoadResult bindModel(const ModelAsset& asset, const std::vector<Binding>& bindings,
                              const std::vector<AnchorSpec>& anchors, const Shape& shape, ModelData& out);
  std::shared_ptr<const ModelDocument> document_;
};

/** The asset keeps the bytes. */
LoadResult parseModel(std::shared_ptr<const uint8_t> bytes, size_t size, ModelAsset& out);

/** Gives the meshes to upload. With a shape, the anchors move along with the surface near them. */
LoadResult bindModel(const ModelAsset& asset, const std::vector<Binding>& bindings, const std::vector<AnchorSpec>& anchors,
                     const Shape& shape, ModelData& out);

/** parseModel and bindModel in one, for a host that needs the model once. The bytes are not kept. */
LoadResult loadModel(const uint8_t* bytes, size_t size, const std::vector<Binding>& bindings, ModelData& out,
                     const std::vector<AnchorSpec>& anchors = {}, const Shape& shape = {});

}
