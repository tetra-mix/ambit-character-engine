#define CGLTF_IMPLEMENTATION
#include "model.hpp"

#include <cgltf.h>

#include <algorithm>
#include <cstring>
#include <glm/geometric.hpp>
#include <glm/gtc/matrix_inverse.hpp>
#include <glm/gtc/matrix_transform.hpp>
#include <glm/gtc/type_ptr.hpp>
#include <limits>
#include <map>
#include <memory>
#include <optional>

namespace ace {
namespace {

struct DataDeleter {
  void operator()(cgltf_data* d) const { cgltf_free(d); }
};

struct Failure {
  LoadStatus status;
  std::string message;
};
using Check = std::optional<Failure>;

Failure unsupported(std::string m) { return {LoadStatus::UnsupportedModel, std::move(m)}; }
Failure invalid(std::string m) { return {LoadStatus::InvalidModel, std::move(m)}; }

std::string nameOf(const char* name) { return name ? name : "(unnamed)"; }

bool isFloatVec3(const cgltf_accessor* a) {
  return a && a->component_type == cgltf_component_type_r_32f && a->type == cgltf_type_vec3 && !a->normalized;
}

bool hasTexture(const cgltf_material* m) {
  if (!m) return false;
  return m->pbr_metallic_roughness.base_color_texture.texture ||
         m->pbr_metallic_roughness.metallic_roughness_texture.texture || m->normal_texture.texture ||
         m->occlusion_texture.texture || m->emissive_texture.texture;
}

std::vector<float> unpack(const cgltf_accessor* a, size_t components) {
  std::vector<float> out(a->count * components);
  cgltf_accessor_unpack_floats(a, out.data(), out.size());
  return out;
}

Check checkDocument(const cgltf_data* d) {
  if (d->extensions_required_count > 0) {
    return unsupported("required extension " + nameOf(d->extensions_required[0]));
  }
  if (d->buffers_count > 1) return unsupported("more than one buffer");
  for (size_t i = 0; i < d->buffers_count; i++) {
    if (d->buffers[i].uri) return unsupported("external buffer " + nameOf(d->buffers[i].uri));
  }
  if (d->skins_count > 0) return unsupported("skins are not supported");
  for (size_t i = 0; i < d->materials_count; i++) {
    if (hasTexture(&d->materials[i])) return unsupported("material " + nameOf(d->materials[i].name) + " uses a texture");
  }
  if (d->scenes_count == 0) return invalid("no scene");
  return std::nullopt;
}

Check checkPrimitive(const cgltf_primitive& p, const std::string& mesh) {
  if (p.type != cgltf_primitive_type_triangles) return unsupported("mesh " + mesh + " has non-triangle primitives");
  const cgltf_accessor *pos = nullptr, *nrm = nullptr;
  for (size_t i = 0; i < p.attributes_count; i++) {
    const cgltf_attribute& a = p.attributes[i];
    if (a.type == cgltf_attribute_type_position) pos = a.data;
    if (a.type == cgltf_attribute_type_normal) nrm = a.data;
    if (a.type == cgltf_attribute_type_color && a.index == 0) {
      const cgltf_accessor* c = a.data;
      bool vec = c->type == cgltf_type_vec3 || c->type == cgltf_type_vec4;
      bool comp = c->component_type == cgltf_component_type_r_32f ||
                  ((c->component_type == cgltf_component_type_r_8u || c->component_type == cgltf_component_type_r_16u) &&
                   c->normalized);
      if (!vec || !comp) return unsupported("mesh " + mesh + " has an unsupported COLOR_0 format");
      if (c->is_sparse) return unsupported("sparse accessors are not supported");
    }
  }
  if (!isFloatVec3(pos) || !isFloatVec3(nrm)) return unsupported("mesh " + mesh + " needs float VEC3 POSITION and NORMAL");
  if (pos->is_sparse || nrm->is_sparse || (p.indices && p.indices->is_sparse)) {
    return unsupported("sparse accessors are not supported");
  }
  for (size_t t = 0; t < p.targets_count; t++) {
    for (size_t i = 0; i < p.targets[t].attributes_count; i++) {
      if (p.targets[t].attributes[i].data->is_sparse) return unsupported("sparse accessors are not supported");
    }
  }
  return std::nullopt;
}

const cgltf_accessor* targetAttribute(const cgltf_morph_target& t, cgltf_attribute_type type) {
  for (size_t i = 0; i < t.attributes_count; i++) {
    if (t.attributes[i].type == type) return t.attributes[i].data;
  }
  return nullptr;
}

using BoundTargets = std::map<const cgltf_node*, std::map<size_t, int>>;

BoundTargets resolveBindings(const cgltf_data* d, const std::vector<Binding>& bindings, LoadResult& result,
                             uint32_t& expressions) {
  BoundTargets bound;
  for (int face = 0; face < kMaxExpressions; face++) {
    BoundTargets side;
    bool any = false, ok = true;
    for (const Binding& b : bindings) {
      if (b.face != face) continue;
      any = true;
      const cgltf_node* found = nullptr;
      int matches = 0;
      for (size_t i = 0; i < d->nodes_count; i++) {
        if (d->nodes[i].name && b.node == d->nodes[i].name) {
          found = &d->nodes[i];
          matches++;
        }
      }
      if (matches != 1) {
        result.warnings.push_back({WarningCode::BindingMissing, "node " + b.node + (matches ? " is not unique" : " was not found")});
        ok = false;
        continue;
      }
      const cgltf_mesh* mesh = found->mesh;
      size_t target = SIZE_MAX;
      for (size_t t = 0; mesh && t < mesh->target_names_count; t++) {
        if (b.target == mesh->target_names[t]) target = t;
      }
      if (target == SIZE_MAX) {
        result.warnings.push_back({WarningCode::BindingMissing, "morph target " + b.target + " was not found on node " + b.node});
        ok = false;
        continue;
      }
      auto other = bound.find(found);
      if (other != bound.end() && other->second.count(target)) {
        result.warnings.push_back({WarningCode::BindingMissing, "node " + b.node + " is already bound to another expression"});
        ok = false;
        continue;
      }
      side[found][target] = face;
    }
    if (!any || !ok) continue;
    expressions |= 1u << face;
    for (auto& [node, targets] : side) bound[node].insert(targets.begin(), targets.end());
  }
  return bound;
}

std::optional<float> weightIn(const Shape& shape, const char* target) {
  for (const auto& [name, weight] : shape) {
    if (target && name == target) return weight;
  }
  return std::nullopt;
}

/** `moved` is how far the shape moves each vertex, or empty when it does not touch this primitive. */
Check buildPrimitive(const cgltf_node* node, const cgltf_primitive& p, const std::map<size_t, int>* targets,
                     const Shape& shape, Primitive& out, std::vector<float>& moved, std::vector<std::string>& names) {
  const cgltf_mesh* mesh = node->mesh;
  const cgltf_accessor *pos = nullptr, *nrm = nullptr, *col = nullptr;
  for (size_t i = 0; i < p.attributes_count; i++) {
    const cgltf_attribute& a = p.attributes[i];
    if (a.type == cgltf_attribute_type_position) pos = a.data;
    if (a.type == cgltf_attribute_type_normal) nrm = a.data;
    if (a.type == cgltf_attribute_type_color && a.index == 0) col = a.data;
  }
  out.position = unpack(pos, 3);
  out.normal = unpack(nrm, 3);
  if (nrm->count != pos->count) return invalid("mesh " + nameOf(mesh->name) + " has mismatched attribute counts");
  if (col) {
    if (col->count != pos->count) return invalid("mesh " + nameOf(mesh->name) + " has mismatched attribute counts");
    size_t n = cgltf_num_components(col->type);
    std::vector<float> raw = unpack(col, n);
    out.color.resize(pos->count * 4, 1.0f);
    for (size_t v = 0; v < pos->count; v++) {
      for (size_t c = 0; c < n; c++) out.color[v * 4 + c] = raw[v * n + c];
    }
  }
  if (p.indices) {
    out.index.resize(p.indices->count);
    cgltf_accessor_unpack_indices(p.indices, out.index.data(), sizeof(uint32_t), out.index.size());
    for (uint32_t i : out.index) {
      if (i >= pos->count) return invalid("mesh " + nameOf(mesh->name) + " has an index out of range");
    }
  } else {
    out.index.resize(pos->count);
    for (size_t i = 0; i < pos->count; i++) out.index[i] = uint32_t(i);
  }
  if (out.index.size() % 3 != 0) return invalid("mesh " + nameOf(mesh->name) + " has a partial triangle");

  const float* weights = node->weights_count ? node->weights : mesh->weights;
  size_t weightsCount = node->weights_count ? node->weights_count : mesh->weights_count;
  for (size_t t = 0; t < p.targets_count; t++) {
    const cgltf_accessor* dp = targetAttribute(p.targets[t], cgltf_attribute_type_position);
    const cgltf_accessor* dn = targetAttribute(p.targets[t], cgltf_attribute_type_normal);
    if ((dp && dp->count != pos->count) || (dn && dn->count != pos->count)) {
      return invalid("morph target of mesh " + nameOf(mesh->name) + " has a mismatched count");
    }
    const int* eye = nullptr;
    if (targets) {
      auto slot = targets->find(t);
      if (slot != targets->end()) eye = &slot->second;
    }
    if (eye) {
      Morph m{*eye, {}, {}};
      m.position = dp ? unpack(dp, 3) : std::vector<float>(pos->count * 3, 0.0f);
      m.normal = dn ? unpack(dn, 3) : std::vector<float>(pos->count * 3, 0.0f);
      out.morphs.push_back(std::move(m));
      continue;
    }
    const char* name = t < mesh->target_names_count ? mesh->target_names[t] : nullptr;
    if (name && std::find(names.begin(), names.end(), name) == names.end()) names.push_back(name);
    const float rest = t < weightsCount ? weights[t] : 0.0f;
    const float w = weightIn(shape, name).value_or(rest);
    if (w == 0.0f && rest == 0.0f) continue;
    if (dp) {
      std::vector<float> d = unpack(dp, 3);
      for (size_t i = 0; i < d.size(); i++) out.position[i] += w * d[i];
      if (w != rest) {
        moved.resize(out.position.size(), 0.0f);
        for (size_t i = 0; i < d.size(); i++) moved[i] += (w - rest) * d[i];
      }
    }
    if (dn) {
      std::vector<float> d = unpack(dn, 3);
      for (size_t i = 0; i < d.size(); i++) out.normal[i] += w * d[i];
    }
  }
  if (out.morphs.size() > size_t(kMaxMorphsPerPrimitive)) {
    return Failure{LoadStatus::InvalidConfig, "more than 4 bound morph targets on node " + nameOf(node->name)};
  }

  cgltf_node_transform_world(node, glm::value_ptr(out.world));
  if (p.material) {
    out.baseColor = glm::make_vec4(p.material->pbr_metallic_roughness.base_color_factor);
    out.roughness = p.material->pbr_metallic_roughness.roughness_factor;
    out.blend = p.material->alpha_mode == cgltf_alpha_mode_blend;
  }
  return std::nullopt;
}

void collectNodes(const cgltf_node* node, std::vector<const cgltf_node*>& out) {
  if (std::find(out.begin(), out.end(), node) != out.end()) return;
  out.push_back(node);
  for (size_t i = 0; i < node->children_count; i++) collectNodes(node->children[i], out);
}

void smoothNormals(std::vector<Primitive>& prims) {
  constexpr int kCells = 24;
  constexpr int kPasses = 3;
  constexpr float kMix = 0.85f;
  glm::vec3 lo(std::numeric_limits<float>::max()), hi(-std::numeric_limits<float>::max());
  for (const Primitive& p : prims) {
    for (size_t i = 0; i < p.position.size(); i += 3) {
      glm::vec3 v = glm::vec3(p.world * glm::vec4(p.position[i], p.position[i + 1], p.position[i + 2], 1));
      lo = glm::min(lo, v);
      hi = glm::max(hi, v);
    }
  }
  float cell = std::max(glm::max(hi.x - lo.x, glm::max(hi.y - lo.y, hi.z - lo.z)) / float(kCells - 2), 1e-6f);
  lo -= glm::vec3(cell);
  glm::ivec3 dim = glm::max(glm::ivec3(glm::ceil((hi - lo) / cell)) + 2, glm::ivec3(2));
  std::vector<glm::vec3> grid(size_t(dim.x) * dim.y * dim.z, glm::vec3(0));
  std::vector<float> weight(grid.size(), 0.0f);
  auto at = [&](int x, int y, int z) { return (size_t(z) * dim.y + y) * dim.x + x; };
  auto corners = [&](glm::vec3 w, auto&& visit) {
    glm::vec3 g = (w - lo) / cell;
    glm::ivec3 b = glm::clamp(glm::ivec3(glm::floor(g)), glm::ivec3(0), dim - 2);
    glm::vec3 f = glm::clamp(g - glm::vec3(b), 0.0f, 1.0f);
    for (int k = 0; k < 8; k++) {
      glm::ivec3 o(k & 1, (k >> 1) & 1, k >> 2);
      glm::vec3 t = glm::mix(1.0f - f, f, glm::vec3(o));
      visit(at(b.x + o.x, b.y + o.y, b.z + o.z), t.x * t.y * t.z);
    }
  };
  for (const Primitive& p : prims) {
    glm::mat3 nm = glm::inverseTranspose(glm::mat3(p.world));
    for (size_t i = 0; i < p.position.size(); i += 3) {
      glm::vec3 w = glm::vec3(p.world * glm::vec4(p.position[i], p.position[i + 1], p.position[i + 2], 1));
      glm::vec3 n = glm::normalize(nm * glm::vec3(p.normal[i], p.normal[i + 1], p.normal[i + 2]));
      corners(w, [&](size_t c, float k) {
        grid[c] += k * n;
        weight[c] += k;
      });
    }
  }
  for (size_t c = 0; c < grid.size(); c++) grid[c] = weight[c] > 0 ? grid[c] / weight[c] : glm::vec3(0);
  std::vector<glm::vec3> tmp(grid.size());
  for (int pass = 0; pass < kPasses; pass++) {
    for (int axis = 0; axis < 3; axis++) {
      glm::ivec3 step(axis == 0, axis == 1, axis == 2);
      for (int z = 0; z < dim.z; z++)
        for (int y = 0; y < dim.y; y++)
          for (int x = 0; x < dim.x; x++) {
            glm::ivec3 q(x, y, z);
            glm::ivec3 a = glm::max(q - step, glm::ivec3(0)), b = glm::min(q + step, dim - 1);
            tmp[at(x, y, z)] = 0.25f * grid[at(a.x, a.y, a.z)] + 0.5f * grid[at(x, y, z)] + 0.25f * grid[at(b.x, b.y, b.z)];
          }
      grid.swap(tmp);
    }
  }
  for (Primitive& p : prims) {
    glm::mat3 nm = glm::inverseTranspose(glm::mat3(p.world));
    glm::mat3 back = glm::inverse(nm);
    for (size_t i = 0; i < p.position.size(); i += 3) {
      glm::vec3 w = glm::vec3(p.world * glm::vec4(p.position[i], p.position[i + 1], p.position[i + 2], 1));
      glm::vec3 n = glm::normalize(nm * glm::vec3(p.normal[i], p.normal[i + 1], p.normal[i + 2]));
      glm::vec3 s(0);
      corners(w, [&](size_t c, float k) { s += k * grid[c]; });
      glm::vec3 m = back * glm::normalize(glm::mix(n, s, kMix) + 1e-6f * n);
      p.normal[i] = m.x;
      p.normal[i + 1] = m.y;
      p.normal[i + 2] = m.z;
    }
  }
}

/** Where vertex `i` is in the scene, without what the shape has `moved` it. */
glm::vec3 restPosition(const Primitive& p, const std::vector<float>& moved, size_t i) {
  glm::vec3 v = glm::make_vec3(&p.position[i * 3]);
  if (!moved.empty()) v -= glm::make_vec3(&moved[i * 3]);
  return glm::vec3(p.world * glm::vec4(v, 1));
}

/** Moves each anchor by the mean of what the vertices nearest to it moved, the nearer the more. */
void followShape(std::vector<Anchor>& anchors, const std::vector<Primitive>& prims,
                 const std::vector<std::vector<float>>& moved) {
  constexpr size_t kNearest = 8;
  struct Near {
    float d2;
    glm::vec3 delta;
  };
  for (Anchor& a : anchors) {
    const glm::vec3 at(a.matrix[3]);
    std::vector<Near> nearest;
    for (size_t k = 0; k < prims.size(); k++) {
      const glm::mat3 world(prims[k].world);
      for (size_t i = 0; i * 3 < prims[k].position.size(); i++) {
        const glm::vec3 d = restPosition(prims[k], moved[k], i) - at;
        const float d2 = glm::dot(d, d);
        if (nearest.size() == kNearest && d2 >= nearest.back().d2) continue;
        const glm::vec3 delta = moved[k].empty() ? glm::vec3(0) : world * glm::make_vec3(&moved[k][i * 3]);
        auto place = std::upper_bound(nearest.begin(), nearest.end(), d2, [](float v, const Near& n) { return v < n.d2; });
        nearest.insert(place, {d2, delta});
        if (nearest.size() > kNearest) nearest.pop_back();
      }
    }
    // An anchor on a vertex would divide by zero.
    const float soft = nearest.back().d2 * 1e-3f + 1e-12f;
    glm::vec3 sum(0);
    float weights = 0.0f;
    for (const Near& n : nearest) {
      const float w = 1.0f / (n.d2 + soft);
      sum += w * n.delta;
      weights += w;
    }
    a.matrix[3] += glm::vec4(sum / weights, 0);
  }
}

Frame computeFrame(const std::vector<Primitive>& prims, const std::vector<std::vector<float>>& moved) {
  glm::vec3 lo(std::numeric_limits<float>::max()), hi(-std::numeric_limits<float>::max());
  for (size_t k = 0; k < prims.size(); k++) {
    for (uint32_t i : prims[k].index) {
      glm::vec3 v = restPosition(prims[k], moved[k], i);
      lo = glm::min(lo, v);
      hi = glm::max(hi, v);
    }
  }
  Frame f;
  f.lo = lo;
  f.hi = hi;
  f.center = (lo + hi) * 0.5f;
  f.minY = lo.y;
  f.height = std::max(hi.y - lo.y, 1e-6f);
  float r2 = 0.0f;
  for (size_t k = 0; k < prims.size(); k++) {
    for (size_t i = 0; i * 3 < prims[k].position.size(); i++) {
      glm::vec3 v = restPosition(prims[k], moved[k], i);
      glm::vec3 d = v - f.center;
      r2 = std::max(r2, glm::dot(d, d));
    }
  }
  f.radius = std::sqrt(r2);
  return f;
}

std::vector<Anchor> resolveAnchors(const cgltf_data* d, const std::vector<const cgltf_node*>& scene,
                                   const std::vector<AnchorSpec>& specs, LoadResult& result) {
  std::vector<Anchor> out;
  for (const AnchorSpec& a : specs) {
    glm::mat4 base(1.0f);
    if (!a.node.empty()) {
      const cgltf_node* found = nullptr;
      int matches = 0;
      for (size_t i = 0; i < d->nodes_count; i++) {
        if (d->nodes[i].name && a.node == d->nodes[i].name) {
          found = &d->nodes[i];
          matches++;
        }
      }
      bool inScene = found && std::find(scene.begin(), scene.end(), found) != scene.end();
      if (matches != 1 || !inScene) {
        std::string why = matches == 0 ? " was not found" : matches > 1 ? " is not unique" : " is not in the scene";
        result.warnings.push_back({WarningCode::AnchorMissing, "anchor " + a.name + ": node " + a.node + why});
        continue;
      }
      cgltf_node_transform_world(found, glm::value_ptr(base));
    }
    glm::mat4 local = glm::translate(glm::mat4(1.0f), a.position) * glm::mat4_cast(glm::normalize(a.rotation));
    out.push_back({a.name, base * local});
  }
  return out;
}

}

struct ModelDocument {
  std::shared_ptr<const uint8_t> bytes;
  std::unique_ptr<cgltf_data, DataDeleter> data;
  /** Of the scene that is shown, a parent before its children. */
  std::vector<const cgltf_node*> nodes;
};

LoadResult parseModel(std::shared_ptr<const uint8_t> bytes, size_t size, ModelAsset& out) {
  auto fail = [](Failure f) { return LoadResult{f.status, std::move(f.message), {}}; };
  if (size > kMaxModelBytes) return fail(unsupported("model is larger than 256 MB"));
  if (size < 12 || std::memcmp(bytes.get(), "glTF", 4) != 0) return fail(invalid("not a GLB file"));

  cgltf_options options{};
  options.type = cgltf_file_type_glb;
  cgltf_data* raw = nullptr;
  if (cgltf_parse(&options, bytes.get(), size, &raw) != cgltf_result_success) return fail(invalid("GLB could not be parsed"));
  auto document = std::make_shared<ModelDocument>();
  document->bytes = std::move(bytes);
  document->data.reset(raw);
  if (Check c = checkDocument(raw)) return fail(*c);
  if (cgltf_load_buffers(&options, raw, nullptr) != cgltf_result_success) return fail(invalid("GLB buffer is missing"));
  if (cgltf_validate(raw) != cgltf_result_success) return fail(invalid("GLB failed validation"));

  const cgltf_scene* scene = raw->scene ? raw->scene : &raw->scenes[0];
  for (size_t i = 0; i < scene->nodes_count; i++) collectNodes(scene->nodes[i], document->nodes);
  for (const cgltf_node* node : document->nodes) {
    if (node->skin) return fail(unsupported("skins are not supported"));
    for (size_t i = 0; node->mesh && i < node->mesh->primitives_count; i++) {
      if (Check c = checkPrimitive(node->mesh->primitives[i], nameOf(node->mesh->name))) return fail(*c);
    }
  }
  out.document_ = std::move(document);
  return {};
}

LoadResult bindModel(const ModelAsset& asset, const std::vector<Binding>& bindings, const std::vector<AnchorSpec>& anchors,
                     const Shape& shape, ModelData& out) {
  const cgltf_data* raw = asset.document_->data.get();
  const std::vector<const cgltf_node*>& nodes = asset.document_->nodes;
  LoadResult result;
  auto fail = [&result](Failure f) {
    result.status = f.status;
    result.message = std::move(f.message);
    return result;
  };

  ModelData model;
  for (size_t i = 0; i < raw->materials_count; i++) model.materials.push_back(raw->materials[i].name ? raw->materials[i].name : "");
  BoundTargets bound = resolveBindings(raw, bindings, result, model.expressions);
  std::vector<std::vector<float>> moved;
  for (const cgltf_node* node : nodes) {
    if (!node->mesh) continue;
    auto it = bound.find(node);
    for (size_t i = 0; i < node->mesh->primitives_count; i++) {
      const cgltf_primitive& p = node->mesh->primitives[i];
      Primitive prim;
      std::vector<float> delta;
      if (Check c = buildPrimitive(node, p, it == bound.end() ? nullptr : &it->second, shape, prim, delta, model.targets)) {
        return fail(*c);
      }
      if (p.material) prim.material = int(p.material - raw->materials);
      if (node->name) prim.node = node->name;
      if (prim.index.empty()) continue;
      model.primitives.push_back(std::move(prim));
      moved.push_back(std::move(delta));
    }
  }
  if (model.primitives.empty()) return fail(invalid("scene has no triangles"));
  for (auto& [node, targets] : bound) {
    bool inScene = std::find(nodes.begin(), nodes.end(), node) != nodes.end();
    if (inScene) continue;
    for (auto& [target, face] : targets) {
      if (model.expressions & (1u << face)) result.warnings.push_back({WarningCode::BindingMissing, "node " + nameOf(node->name) + " is not in the scene"});
      model.expressions &= ~(1u << face);
    }
  }
  for (int face = 0; face < kFaceCount; face++) model.caps.face[face] = model.expressions & (1u << face);
  smoothNormals(model.primitives);
  model.frame = computeFrame(model.primitives, moved);
  model.anchors = resolveAnchors(raw, nodes, anchors, result);
  const bool shaped = std::any_of(moved.begin(), moved.end(), [](const auto& m) { return !m.empty(); });
  if (shaped) followShape(model.anchors, model.primitives, moved);
  out = std::move(model);
  return result;
}

LoadResult loadModel(const uint8_t* bytes, size_t size, const std::vector<Binding>& bindings, ModelData& out,
                     const std::vector<AnchorSpec>& anchors, const Shape& shape) {
  ModelAsset asset;
  LoadResult parsed = parseModel(std::shared_ptr<const uint8_t>(bytes, [](const uint8_t*) {}), size, asset);
  return parsed.status == LoadStatus::Ok ? bindModel(asset, bindings, anchors, shape, out) : parsed;
}

}
