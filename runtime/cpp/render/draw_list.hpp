#pragma once

#include <glm/mat4x4.hpp>
#include <glm/vec4.hpp>
#include <vector>

#include "core/behavior.hpp"
#include "core/frame.hpp"
#include "model/model.hpp"

namespace ace {

/** What a primitive looks like, without its vertices. */
struct PrimitiveLook {
  glm::mat4 world{1.0f};
  glm::vec4 baseColor{1.0f};
  float roughness = 1.0f;
  bool blend = false;
  int material = -1;
  /** The expression that drives each morph target, or -1. */
  int morphFace[kMaxMorphsPerPrimitive] = {-1, -1, -1, -1};
};

PrimitiveLook lookOf(const Primitive& p);

/** One mesh to draw. `mesh` is a number the renderer understands. */
struct DrawItem {
  int mesh;
  const std::vector<PrimitiveLook>* looks;
  glm::mat4 matrix;
  /** kMaxExpressions weights, or null for none. */
  const float* face = nullptr;
  const std::vector<MaterialOverride>* materials = nullptr;
  /** A flag for each primitive that is left out, or null to draw them all. */
  const std::vector<uint8_t>* hidden = nullptr;
};

struct DrawCall {
  int mesh;
  int primitive;
  glm::mat4 matrix;
  glm::vec4 base;
  glm::vec4 weights;
  float roughness;
};

/** In pixels from the top left. */
struct PixelRect {
  int x, y, w, h;
};

/** One character with all it wears, in its own part of the target. */
struct View {
  PixelRect rect;
  glm::mat4 projection;
  std::vector<DrawCall> opaque;
  /** Drawn after `opaque`, in this order, without writing depth. */
  std::vector<DrawCall> blended;
};

/** The range of depth a graphics API clips to. */
enum class ClipDepth { MinusOneToOne, ZeroToOne };

/**
 * The projection of the view `index` of `count`. Each view gets a part of the depth range of its own, and a later one is in
 * front, so that characters that overlap do not cut into each other.
 */
glm::mat4 viewProjection(const Ortho& o, ClipDepth clip, int index = 0, int count = 1);

View makeView(const PixelRect& rect, const glm::mat4& projection, const std::vector<DrawItem>& items);

}
