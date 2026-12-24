#pragma once

#include <cstdint>
#include <optional>
#include <string>
#include <vector>

#include "core/behavior.hpp"
#include "core/frame.hpp"
#include "model/model.hpp"

namespace ace {

/** What changes on a part while an accessory covers a place, such as the hair under a hat. The names are those of nodes. */
struct Cover {
  /** One of the names in AssetDefaults::covers. */
  std::string place;
  std::vector<std::string> hide;
  /** Only drawn while the place is covered. */
  std::vector<std::string> show;
};

/** What a host says about a part, next to the bytes of its GLB. */
struct PartDescription {
  std::vector<Binding> bindings;
  std::vector<Cover> under;
};

/** What a session keeps of a part. The meshes stay with the host. */
struct Part {
  /** A number the host picks. */
  int id = 0;
  Capabilities caps;
  /** As ModelData::expressions. */
  uint32_t expressions = 0;
  /** In the frame of the character that wears it. */
  Extent extent;
  std::vector<std::string> materials;
  /** The name of the node of each primitive. */
  std::vector<std::string> nodes;
  std::vector<Cover> under;
};

/** A part has the coordinates of the character, so its size is measured in the frame of that character. */
Part makePart(int id, const ModelData& data, const PartDescription& description, const Frame& character);

/** How far a model reaches in the frame of the character. */
Extent extentIn(const ModelData& data, const Frame& character);

/** A color for every material with this name, on the character and on all its parts. */
struct NamedColor {
  std::string material;
  std::optional<glm::vec3> color;
  std::optional<float> opacity;
};

std::vector<MaterialOverride> resolveColors(const std::vector<NamedColor>& colors, const std::vector<std::string>& materials);

/** One flag for each primitive. `covered` tells whether a place is. */
template <typename Covered>
std::vector<uint8_t> hiddenPrimitives(const Part& part, Covered covered) {
  std::vector<uint8_t> hidden(part.nodes.size(), 0);
  for (const Cover& c : part.under) {
    const bool on = covered(c.place);
    for (size_t i = 0; i < part.nodes.size(); i++) {
      for (const std::string& n : on ? c.hide : c.show) {
        if (n == part.nodes[i]) hidden[i] = 1;
      }
    }
  }
  return hidden;
}

}
