#pragma once

#include <cstdint>
#include <glm/mat4x4.hpp>
#include <vector>

#include "attachment/attachment.hpp"
#include "core/frame.hpp"

namespace ace {

/**
 * All a renderer needs for one picture. Matrices are column-major, right-handed and Y-up.
 * The material overrides in `items` belong to the session and stay valid until it changes.
 */
struct RenderSnapshot {
  /** The number of ticks so far. */
  uint64_t frameNo = 0;
  /** Goes up by one with every model. A picture of an older generation shows the wrong meshes. */
  uint64_t modelGeneration = 0;
  glm::mat4 root{1.0f};
  float face[kFaceCount] = {0.0f, 0.0f, 0.0f, 0.0f};
  std::vector<RenderItem> items;
  /** With the easing towards new accessories already applied. */
  Extent extent;
  float jumpHeight = 0.0f;
};

inline Ortho framing(const RenderSnapshot& s, float aspect) { return framing(s.extent, s.jumpHeight, aspect); }

}
