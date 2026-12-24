#pragma once

#include <cstdint>
#include <glm/mat4x4.hpp>
#include <vector>

#include "attachment/attachment.hpp"
#include "core/frame.hpp"

namespace ace {

/** A part of the character. It is drawn with the matrix and the face of the character. */
struct PartItem {
  /** Part::id. */
  int part;
  std::vector<MaterialOverride> materials;
  /** One flag for each primitive. */
  std::vector<uint8_t> hidden;
};

/**
 * All a renderer needs for one picture. Matrices are column-major, right-handed and Y-up.
 * It holds everything itself, so it stays valid when the session goes on.
 */
struct RenderSnapshot {
  /** The number of ticks so far. */
  uint64_t frameNo = 0;
  /** Goes up by one with every model. A picture of an older generation shows the wrong meshes. */
  uint64_t modelGeneration = 0;
  glm::mat4 root{1.0f};
  /** The weights of the expressions, by the number in Binding::face. Parts take them too. */
  float face[kMaxExpressions] = {};
  /** The colors of the character itself. */
  std::vector<MaterialOverride> materials;
  std::vector<PartItem> parts;
  std::vector<RenderItem> items;
  /** With the easing towards new accessories already applied. */
  Extent extent;
  float jumpHeight = 0.0f;
};

inline Ortho framing(const RenderSnapshot& s, float aspect) { return framing(s.extent, s.jumpHeight, aspect); }

}
