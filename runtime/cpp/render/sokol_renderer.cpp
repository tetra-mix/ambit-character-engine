#include "sokol_renderer.hpp"

#include <algorithm>
#include <cstring>
#include <glm/gtc/matrix_inverse.hpp>
#include <glm/gtc/type_ptr.hpp>

#include "render/shaders/character.glsl.h"

namespace ace {
namespace {

constexpr int kVertexFloats = 10;  // position, normal, color
constexpr int kMorphFloats = 6;    // position, normal
constexpr size_t kMaxDraws = 2000;
constexpr int kUniformBytesPerDraw = 512;  // Two blocks, each aligned to 256.

bool alive = false;

void append(std::vector<float>& out, const std::vector<float>& from, size_t vertex, size_t n) {
  out.insert(out.end(), from.begin() + std::ptrdiff_t(vertex * n), from.begin() + std::ptrdiff_t((vertex + 1) * n));
}

}

bool SokolRenderer::exists() { return alive; }

SokolRenderer::SokolRenderer(Surface& surface) : surface_(surface) {
  if (!surface.makeCurrent()) throw GpuError("the graphics context could not be used");
  sg_desc desc{};
  desc.environment = surface.environment();
  desc.buffer_pool_size = 512;
  desc.uniform_buffer_size = int(kMaxDraws + 1) * kUniformBytesPerDraw;
  desc.logger.user_data = this;
  desc.logger.func = [](const char*, uint32_t level, uint32_t item, const char* message, uint32_t, const char*, void* self) {
    std::string& error = static_cast<SokolRenderer*>(self)->error_;
    if (level <= 1 && error.empty()) error = message ? message : "sokol_gfx error " + std::to_string(item);
  };
  sg_setup(&desc);
  alive = true;
  try {
    shader_ = sg_make_shader(character_program_shader_desc(sg_query_backend()));
    // What a primitive without a morph target reads instead. One element serves all vertices.
    const float none[kMorphFloats] = {};
    sg_buffer_desc zeros{};
    zeros.data = SG_RANGE(none);
    zeros_ = sg_make_buffer(&zeros);
    surface.setup();
    throwOnError("the GPU could not be set up");
  } catch (...) {
    surface.teardown();
    sg_shutdown();
    alive = false;
    throw;
  }
}

SokolRenderer::~SokolRenderer() {
  surface_.makeCurrent();
  surface_.teardown();
  sg_shutdown();
  alive = false;
}

void SokolRenderer::throwOnError(const char* what) {
  if (error_.empty()) return;
  std::string message = std::string(what) + ": " + error_;
  error_.clear();
  throw GpuError(message);
}

ClipDepth SokolRenderer::clipDepth() const {
  return sg_query_backend() == SG_BACKEND_GLCORE ? ClipDepth::MinusOneToOne : ClipDepth::ZeroToOne;
}

int SokolRenderer::upload(const ModelData& data) {
  std::vector<float> vertices;
  std::vector<uint32_t> indices;
  Mesh mesh;
  const std::vector<float> white{1, 1, 1, 1};
  for (const ace::Primitive& p : data.primitives) {
    const size_t count = p.position.size() / 3;
    Primitive out{int(p.morphs.size()), int(p.index.size()), int(vertices.size() * sizeof(float)), {},
                  int(indices.size() * sizeof(uint32_t))};
    for (size_t v = 0; v < count; v++) {
      append(vertices, p.position, v, 3);
      append(vertices, p.normal, v, 3);
      if (p.color.empty()) append(vertices, white, 0, 4);
      else append(vertices, p.color, v, 4);
    }
    for (size_t m = 0; m < p.morphs.size(); m++) {
      out.morphOffset[m] = int(vertices.size() * sizeof(float));
      for (size_t v = 0; v < count; v++) {
        append(vertices, p.morphs[m].position, v, 3);
        append(vertices, p.morphs[m].normal, v, 3);
      }
    }
    indices.insert(indices.end(), p.index.begin(), p.index.end());
    mesh.primitives.push_back(out);
  }

  if (!surface_.makeCurrent()) return 0;
  sg_buffer_desc vertex{};
  vertex.data = {vertices.data(), vertices.size() * sizeof(float)};
  mesh.vertices = sg_make_buffer(&vertex);
  sg_buffer_desc index{};
  index.usage.index_buffer = true;
  index.data = {indices.data(), indices.size() * sizeof(uint32_t)};
  mesh.indices = sg_make_buffer(&index);
  if (!error_.empty() || sg_query_buffer_state(mesh.vertices) != SG_RESOURCESTATE_VALID ||
      sg_query_buffer_state(mesh.indices) != SG_RESOURCESTATE_VALID) {
    error_.clear();
    sg_destroy_buffer(mesh.vertices);
    sg_destroy_buffer(mesh.indices);
    return 0;
  }
  auto free = std::find_if(meshes_.begin(), meshes_.end(), [](const Mesh& m) { return m.primitives.empty(); });
  if (free == meshes_.end()) free = meshes_.insert(free, Mesh{});
  *free = std::move(mesh);
  return int(free - meshes_.begin()) + 1;
}

void SokolRenderer::release(int mesh) {
  surface_.makeCurrent();
  Mesh& m = meshes_[size_t(mesh - 1)];
  sg_destroy_buffer(m.vertices);
  sg_destroy_buffer(m.indices);
  m = {};
}

sg_pipeline SokolRenderer::pipeline(int morphs, bool blend) {
  sg_pipeline& p = pipelines_[morphs][blend];
  if (p.id) return p;
  sg_pipeline_desc d{};
  d.shader = shader_;
  auto attribute = [&](int slot, int buffer, int offset, sg_vertex_format format) {
    d.layout.attrs[slot].buffer_index = buffer;
    d.layout.attrs[slot].offset = offset * int(sizeof(float));
    d.layout.attrs[slot].format = format;
  };
  d.layout.buffers[0].stride = kVertexFloats * int(sizeof(float));
  attribute(ATTR_character_program_a_position, 0, 0, SG_VERTEXFORMAT_FLOAT3);
  attribute(ATTR_character_program_a_normal, 0, 3, SG_VERTEXFORMAT_FLOAT3);
  attribute(ATTR_character_program_a_color, 0, 6, SG_VERTEXFORMAT_FLOAT4);
  constexpr int kPositions[kMaxMorphsPerPrimitive] = {ATTR_character_program_a_dp0, ATTR_character_program_a_dp1,
                                                      ATTR_character_program_a_dp2, ATTR_character_program_a_dp3};
  constexpr int kNormals[kMaxMorphsPerPrimitive] = {ATTR_character_program_a_dn0, ATTR_character_program_a_dn1,
                                                    ATTR_character_program_a_dn2, ATTR_character_program_a_dn3};
  for (int m = 0; m < kMaxMorphsPerPrimitive; m++) {
    d.layout.buffers[m + 1].stride = kMorphFloats * int(sizeof(float));
    if (m >= morphs) d.layout.buffers[m + 1].step_func = SG_VERTEXSTEP_PER_INSTANCE;
    attribute(kPositions[m], m + 1, 0, SG_VERTEXFORMAT_FLOAT3);
    attribute(kNormals[m], m + 1, 3, SG_VERTEXFORMAT_FLOAT3);
  }
  d.index_type = SG_INDEXTYPE_UINT32;
  d.face_winding = SG_FACEWINDING_CCW;
  d.cull_mode = SG_CULLMODE_NONE;
  d.sample_count = Surface::kSamples;
  d.depth.pixel_format = Surface::kDepthFormat;
  d.depth.compare = SG_COMPAREFUNC_LESS;
  d.depth.write_enabled = !blend;
  d.colors[0].pixel_format = surface_.colorFormat();
  if (blend) {
    d.colors[0].blend.enabled = true;
    d.colors[0].blend.src_factor_rgb = d.colors[0].blend.src_factor_alpha = SG_BLENDFACTOR_ONE;
    d.colors[0].blend.dst_factor_rgb = d.colors[0].blend.dst_factor_alpha = SG_BLENDFACTOR_ONE_MINUS_SRC_ALPHA;
  }
  return p = sg_make_pipeline(&d);
}

void SokolRenderer::drawPrimitive(const DrawCall& call, const glm::mat4& projection, bool blend) {
  const Mesh& mesh = meshes_[size_t(call.mesh - 1)];
  const Primitive& p = mesh.primitives[size_t(call.primitive)];
  sg_apply_pipeline(pipeline(p.morphs, blend));
  sg_bindings bindings{};
  bindings.vertex_buffers[0] = mesh.vertices;
  bindings.vertex_buffer_offsets[0] = p.vertexOffset;
  for (int m = 0; m < kMaxMorphsPerPrimitive; m++) {
    bindings.vertex_buffers[m + 1] = m < p.morphs ? mesh.vertices : zeros_;
    if (m < p.morphs) bindings.vertex_buffer_offsets[m + 1] = p.morphOffset[m];
  }
  bindings.index_buffer = mesh.indices;
  bindings.index_buffer_offset = p.indexOffset;
  sg_apply_bindings(&bindings);

  character_vs_params_t vs{};
  const glm::mat4 normal(glm::inverseTranspose(glm::mat3(call.matrix)));
  std::memcpy(vs.u_model, glm::value_ptr(call.matrix), sizeof vs.u_model);
  std::memcpy(vs.u_normal, glm::value_ptr(normal), sizeof vs.u_normal);
  std::memcpy(vs.u_projection, glm::value_ptr(projection), sizeof vs.u_projection);
  std::memcpy(vs.u_weights, glm::value_ptr(call.weights), sizeof vs.u_weights);
  character_fs_params_t fs{};
  std::memcpy(fs.u_base, glm::value_ptr(call.base), sizeof fs.u_base);
  fs.u_roughness = call.roughness;
  sg_apply_uniforms(UB_character_vs_params, SG_RANGE(vs));
  sg_apply_uniforms(UB_character_fs_params, SG_RANGE(fs));
  sg_draw(0, p.count, 1);
}

void SokolRenderer::draw(const std::vector<View>& views, sg_pass pass) {
  size_t draws = 0;
  for (const View& v : views) draws += v.opaque.size() + v.blended.size();
  if (draws > kMaxDraws) throw GpuError("more than 2000 primitives in one picture");

  pass.action.colors[0].load_action = SG_LOADACTION_CLEAR;
  pass.action.colors[0].clear_value = {0, 0, 0, 0};
  pass.action.depth.load_action = SG_LOADACTION_CLEAR;
  pass.action.depth.clear_value = 1.0f;
  sg_begin_pass(&pass);
  for (const View& v : views) {
    sg_apply_viewport(v.rect.x, v.rect.y, v.rect.w, v.rect.h, true);
    for (bool blend : {false, true}) {
      for (const DrawCall& call : blend ? v.blended : v.opaque) drawPrimitive(call, v.projection, blend);
    }
  }
  sg_end_pass();
  sg_commit();
  throwOnError("the picture could not be drawn");
}

}
