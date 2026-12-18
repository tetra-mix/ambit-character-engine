#pragma once

#include <glm/mat4x4.hpp>
#include <glm/vec3.hpp>

#include "types.hpp"

namespace ace {

struct Frame {
  glm::vec3 lo{-0.5f};
  glm::vec3 hi{0.5f};
  glm::vec3 center{0.0f};
  float minY = -0.5f;
  float height = 1.0f;
  float radius = 0.5f;
};

struct Extent {
  float radius = 0.5f;
  float top = 0.5f;
};

struct Ortho {
  float left, right, bottom, top, near, far;
};

glm::mat4 rootMatrix(const Pose& pose, const Frame& frame);
Extent characterExtent(const Frame& frame);
Ortho framing(const Extent& extent, float jumpHeight, float aspect);
inline Ortho framing(const Frame& frame, float jumpHeight, float aspect) {
  return framing(characterExtent(frame), jumpHeight, aspect);
}

}
