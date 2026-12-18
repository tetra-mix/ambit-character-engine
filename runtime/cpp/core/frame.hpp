#pragma once

#include <glm/mat4x4.hpp>
#include <glm/vec3.hpp>

#include "types.hpp"

namespace ace {

// Rest-pose bounds of the model in its own world space.
struct Frame {
  glm::vec3 center{0.0f};
  float minY = -0.5f;
  float height = 1.0f;
  float radius = 0.5f;
};

struct Ortho {
  float left, right, bottom, top, near, far;
};

glm::mat4 rootMatrix(const Pose& pose, const Frame& frame);
Ortho framing(const Frame& frame, float jumpHeight, float aspect);

}  // namespace ace
