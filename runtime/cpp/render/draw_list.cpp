#include "draw_list.hpp"

#include <algorithm>
#include <glm/gtc/matrix_transform.hpp>

namespace ace {
namespace {

glm::vec4 effectiveColor(const PrimitiveLook& look, const std::vector<MaterialOverride>* materials) {
  glm::vec4 c = look.baseColor;
  if (!materials || look.material < 0) return c;
  for (const MaterialOverride& o : *materials) {
    if (o.material != look.material) continue;
    if (o.color) c = glm::vec4(*o.color, c.a);
    if (o.opacity) c.a = *o.opacity;
  }
  return c;
}

}

PrimitiveLook lookOf(const Primitive& p) {
  PrimitiveLook look{p.world, p.baseColor, p.roughness, p.blend, p.material};
  for (size_t m = 0; m < p.morphs.size(); m++) look.morphFace[m] = p.morphs[m].face;
  return look;
}

glm::mat4 viewProjection(const Ortho& o, ClipDepth clip, int index, int count) {
  glm::mat4 m = glm::orthoRH_NO(o.left, o.right, o.bottom, o.top, o.near, o.far);
  if (count == 1 && clip == ClipDepth::MinusOneToOne) return m;
  // From -1..1 to the part of 0..1 that belongs to this view, and from there to what the API clips to.
  float scale = 0.5f / float(count);
  float offset = (float(count - 1 - index) + 0.5f) / float(count);
  if (clip == ClipDepth::MinusOneToOne) {
    scale *= 2.0f;
    offset = offset * 2.0f - 1.0f;
  }
  glm::mat4 depth(1.0f);
  depth[2][2] = scale;
  depth[3][2] = offset;
  return depth * m;
}

View makeView(const PixelRect& rect, const glm::mat4& projection, const std::vector<DrawItem>& items) {
  View view{rect, projection, {}, {}};
  struct Blended {
    float depth;
    DrawCall call;
  };
  std::vector<Blended> blended;
  for (const DrawItem& item : items) {
    for (size_t i = 0; i < item.looks->size(); i++) {
      if (item.hidden && (*item.hidden)[i]) continue;
      const PrimitiveLook& look = (*item.looks)[i];
      DrawCall call{item.mesh, int(i), item.matrix * look.world, effectiveColor(look, item.materials), glm::vec4(0.0f),
                    look.roughness};
      for (int m = 0; item.face && m < kMaxMorphsPerPrimitive; m++) {
        if (look.morphFace[m] >= 0) call.weights[m] = item.face[look.morphFace[m]];
      }
      if (look.blend || call.base.a < 1.0f) blended.push_back({item.matrix[3][2], call});
      else view.opaque.push_back(call);
    }
  }
  std::stable_sort(blended.begin(), blended.end(), [](const Blended& a, const Blended& b) { return a.depth < b.depth; });
  for (Blended& b : blended) view.blended.push_back(b.call);
  return view;
}

}
