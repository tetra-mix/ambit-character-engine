#include "appearance.hpp"

#include <algorithm>
#include <cmath>
#include <glm/geometric.hpp>

namespace ace {

Extent extentIn(const ModelData& data, const Frame& character) {
  float r2 = 0.0f, top = character.lo.y;
  for (const Primitive& p : data.primitives) {
    for (size_t i = 0; i < p.position.size(); i += 3) {
      const glm::vec3 v(p.world * glm::vec4(p.position[i], p.position[i + 1], p.position[i + 2], 1));
      const glm::vec3 d = v - character.center;
      r2 = std::max(r2, glm::dot(d, d));
      top = std::max(top, v.y);
    }
  }
  return {std::sqrt(r2) / character.height, (top - character.center.y) / character.height};
}

Part makePart(int id, const ModelData& data, const PartDescription& description, const Frame& character) {
  Part part{id, data.caps, data.expressions, extentIn(data, character), data.materials, {}, description.under};
  for (const Primitive& p : data.primitives) part.nodes.push_back(p.node);
  return part;
}

std::vector<MaterialOverride> resolveColors(const std::vector<NamedColor>& colors, const std::vector<std::string>& materials) {
  std::vector<MaterialOverride> out;
  for (const NamedColor& c : colors) {
    for (size_t i = 0; i < materials.size(); i++) {
      if (materials[i] == c.material) out.push_back({int(i), c.color, c.opacity});
    }
  }
  return out;
}

}
