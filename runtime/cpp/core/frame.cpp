#include "frame.hpp"

#include <algorithm>
#include <cmath>
#include <glm/gtc/matrix_transform.hpp>
#include <glm/gtc/quaternion.hpp>

namespace ace {

namespace {
constexpr float kStretchMargin = 1.1f;
constexpr float kTallestStretch = 1.14f;
constexpr float kMaxLift = 0.10f;
constexpr float kMaxShift = 0.09f;
}

glm::mat4 rootMatrix(const Pose& pose, const Frame& frame) {
  const glm::vec3 bottom(0.0f, (frame.minY - frame.center.y) / frame.height, 0.0f);
  const float side = 1.0f / std::sqrt(pose.scaleY);
  glm::mat4 m = glm::translate(glm::mat4(1.0f), pose.translate);
  m *= glm::mat4_cast(pose.rotate);
  m = glm::translate(m, bottom);
  m = glm::scale(m, pose.grow * glm::vec3(side, pose.scaleY, side));
  m = glm::translate(m, -bottom);
  m = glm::scale(m, glm::vec3(1.0f / frame.height));
  return glm::translate(m, -frame.center);
}

Extent characterExtent(const Frame& frame) {
  return {frame.radius / frame.height, 0.5f};
}

Ortho framing(const Extent& extent, float jumpHeight, float aspect) {
  const float half = kStretchMargin * extent.radius;
  const float stretchedTop = kTallestStretch * (extent.top + 0.5f) - 0.5f;
  const float lift = std::max(jumpHeight, kMaxLift);
  float left = -half - kMaxShift, right = half + kMaxShift, bottom = -half, top = std::max(half, stretchedTop) + lift;
  const float width = right - left, height = top - bottom;
  if (width / height < aspect) {
    const float grow = (height * aspect - width) / 2;
    left -= grow;
    right += grow;
  } else {
    const float grow = (width / aspect - height) / 2;
    bottom -= grow;
    top += grow;
  }
  const float depth = 2.0f * half + lift + 1.0f;
  return {left, right, bottom, top, -depth, depth};
}

}
