#pragma once

#include <GLES3/gl3.h>

#include <glm/mat4x4.hpp>
#include <vector>

#include "core/behavior.hpp"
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
  bool blend = false;
  int material = -1;
  int morphEye[kMaxMorphsPerPrimitive] = {-1, -1, -1, -1};
};

using GpuModel = std::vector<GpuPrimitive>;

class Renderer {
 public:
  bool init();
  bool upload(const ModelData& model, GpuModel& out);
  void release(GpuModel& model);
  void forget();
  struct Item {
    const GpuModel* model;
    glm::mat4 matrix;
    const float* face;
    const std::vector<MaterialOverride>* materials = nullptr;
  };

  void draw(const std::vector<Item>& items, const glm::mat4& projection);

 private:
  GLuint program_ = 0;
  void drawPrimitive(const GpuPrimitive& g, const glm::mat4& matrix, const float* face, const glm::vec4& base);

  GLint uModel_ = -1, uNormal_ = -1, uProjection_ = -1, uWeights_ = -1, uBase_ = -1, uRoughness_ = -1;
};

}
