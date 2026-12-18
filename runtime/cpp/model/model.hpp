#pragma once

#include <cstdint>
#include <glm/mat4x4.hpp>
#include <glm/vec4.hpp>
#include <string>
#include <vector>

#include "core/frame.hpp"
#include "core/types.hpp"

namespace ace {

inline constexpr size_t kMaxModelBytes = 256u << 20;
inline constexpr int kMaxMorphsPerPrimitive = 4;

struct Binding {
  int eye;
  std::string node;
  std::string target;
};

struct Morph {
  int eye;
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
  std::vector<Morph> morphs;
};

struct ModelData {
  std::vector<Primitive> primitives;
  Frame frame;
  Capabilities caps;
};

enum class LoadStatus : uint8_t { Ok, InvalidModel, UnsupportedModel, InvalidConfig };

struct LoadResult {
  LoadStatus status = LoadStatus::Ok;
  std::string message;
  std::vector<std::string> warnings;
};

LoadResult loadModel(const uint8_t* bytes, size_t size, const std::vector<Binding>& bindings, ModelData& out);

}  // namespace ace
