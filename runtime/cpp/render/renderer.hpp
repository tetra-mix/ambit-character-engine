#pragma once

#include <GLES3/gl3.h>

#include <vector>

#include "model/model.hpp"
#include "render/draw_list.hpp"

namespace ace {

struct GpuPrimitive {
  GLuint vao = 0;
  std::vector<GLuint> buffers;
  GLsizei count = 0;
  int morphs = 0;
  bool hasColor = false;
};

struct GpuModel {
  std::vector<GpuPrimitive> primitives;
  std::vector<PrimitiveLook> looks;
};

class Renderer {
 public:
  bool init();
  bool upload(const ModelData& model, GpuModel& out);
  void release(GpuModel& model);
  void forget();

  /** Clears the canvas and draws the views in order. DrawCall::mesh is an index into `meshes`. */
  void draw(const std::vector<const GpuModel*>& meshes, const std::vector<View>& views, int height);

 private:
  GLuint program_ = 0;
  void drawPrimitive(const GpuPrimitive& g, const DrawCall& call);

  GLint uModel_ = -1, uNormal_ = -1, uProjection_ = -1, uWeights_ = -1, uBase_ = -1, uRoughness_ = -1;
};

}
