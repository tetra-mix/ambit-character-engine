#pragma once

#include <GLES3/gl3.h>

#include <glm/mat4x4.hpp>
#include <vector>

#include "model/model.hpp"

namespace ace {

struct GpuPrimitive {
  GLuint vao = 0;
  std::vector<GLuint> buffers;
  GLsizei count = 0;
  glm::mat4 world{1.0f};
  glm::vec4 baseColor{1.0f};
  float roughness = 1.0f;
  bool hasColor = false;
  int morphEye[kMaxMorphsPerPrimitive] = {-1, -1, -1, -1};
};

using GpuModel = std::vector<GpuPrimitive>;

class Renderer {
 public:
  bool init();
  bool upload(const ModelData& model, GpuModel& out);
  void release(GpuModel& model);
  void forget();
  void draw(const GpuModel& model, const glm::mat4& root, const glm::mat4& projection, const float eye[2]);

 private:
  GLuint program_ = 0;
  GLint uModel_ = -1, uNormal_ = -1, uProjection_ = -1, uWeights_ = -1, uBase_ = -1, uRoughness_ = -1;
};

}  // namespace ace
