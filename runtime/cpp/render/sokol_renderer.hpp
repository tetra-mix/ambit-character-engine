#pragma once

#include <string>
#include <vector>

#include "render/draw_list.hpp"
#include "scene/scene.hpp"
#include "surface/surface.hpp"

namespace ace {

/**
 * Draws with Metal, Direct3D 11 or OpenGL. sokol_gfx keeps its state in globals, so there can only be one at a time, on one
 * thread. The surface must outlive it.
 */
class SokolRenderer : public MeshStore {
 public:
  /** Throws GpuError. */
  explicit SokolRenderer(Surface& surface);
  ~SokolRenderer() override;
  SokolRenderer(const SokolRenderer&) = delete;
  SokolRenderer& operator=(const SokolRenderer&) = delete;

  /** True while one exists. */
  static bool exists();

  int upload(const ModelData& data) override;
  void release(int mesh) override;

  ClipDepth clipDepth() const;
  /** Fills the pass with the views on a transparent background and hands it to the GPU. Throws GpuError. */
  void draw(const std::vector<View>& views, sg_pass pass);

 private:
  struct Primitive {
    int morphs;
    int count;
    int vertexOffset;
    int morphOffset[kMaxMorphsPerPrimitive];
    int indexOffset;
  };
  struct Mesh {
    sg_buffer vertices{};
    sg_buffer indices{};
    std::vector<Primitive> primitives;
  };

  sg_pipeline pipeline(int morphs, bool blend);
  void drawPrimitive(const DrawCall& call, const glm::mat4& projection, bool blend);
  void throwOnError(const char* what);

  Surface& surface_;
  sg_shader shader_{};
  sg_buffer zeros_{};
  sg_pipeline pipelines_[kMaxMorphsPerPrimitive + 1][2]{};
  /** The number of a mesh is its index here plus one. A released one stays empty until it is used again. */
  std::vector<Mesh> meshes_;
  std::string error_;
};

}
