#include "renderer.hpp"

#include <algorithm>
#include <glm/gtc/matrix_inverse.hpp>
#include <glm/gtc/type_ptr.hpp>

namespace ace {
namespace {

enum Attribute : GLuint { kPosition = 0, kNormal = 1, kColor = 2, kMorphPosition = 3, kMorphNormal = 7 };

const char* kVertex = R"(#version 300 es
layout(location = 0) in vec3 a_position;
layout(location = 1) in vec3 a_normal;
layout(location = 2) in vec4 a_color;
layout(location = 3) in vec3 a_dp0;
layout(location = 4) in vec3 a_dp1;
layout(location = 5) in vec3 a_dp2;
layout(location = 6) in vec3 a_dp3;
layout(location = 7) in vec3 a_dn0;
layout(location = 8) in vec3 a_dn1;
layout(location = 9) in vec3 a_dn2;
layout(location = 10) in vec3 a_dn3;
uniform mat4 u_model;
uniform mat3 u_normal;
uniform mat4 u_projection;
uniform vec4 u_weights;
out vec3 v_normal;
out vec4 v_color;
void main() {
  vec4 w = u_weights;
  vec3 p = a_position + w.x * a_dp0 + w.y * a_dp1 + w.z * a_dp2 + w.w * a_dp3;
  vec3 n = a_normal + w.x * a_dn0 + w.y * a_dn1 + w.z * a_dn2 + w.w * a_dn3;
  v_normal = u_normal * n;
  v_color = a_color;
  gl_Position = u_projection * u_model * vec4(p, 1.0);
}
)";

const char* kFragment = R"(#version 300 es
precision highp float;
in vec3 v_normal;
in vec4 v_color;
uniform vec4 u_base;
uniform float u_roughness;
out vec4 o_color;
vec3 toSrgb(vec3 c) {
  return mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(vec3(0.0031308), c));
}
void main() {
  vec3 n = normalize(v_normal);
  if (!gl_FrontFacing) n = -n;
  vec3 albedo = v_color.rgb * u_base.rgb;
  vec3 light = normalize(vec3(-0.3, 0.6, 0.75));
  float wrap = clamp((dot(n, light) + 0.25) / 1.25, 0.0, 1.0);
  float shade = mix(0.52, 1.0, wrap) * mix(0.86, 1.0, n.y * 0.5 + 0.5);
  vec3 halfway = normalize(light + vec3(0.0, 0.0, 1.0));
  float spec = pow(max(dot(n, halfway), 0.0), mix(48.0, 8.0, u_roughness)) * 0.07 * (1.0 - 0.7 * u_roughness);
  vec3 c = albedo * shade * 1.12 + spec;
  float a = u_base.a * v_color.a;
  o_color = vec4(toSrgb(c) * a, a);
}
)";

glm::vec4 effectiveColor(const GpuPrimitive& g, const std::vector<MaterialOverride>* materials) {
  glm::vec4 c = g.baseColor;
  if (!materials || g.material < 0) return c;
  for (const MaterialOverride& o : *materials) {
    if (o.material != g.material) continue;
    if (o.color) c = glm::vec4(*o.color, c.a);
    if (o.opacity) c.a = *o.opacity;
  }
  return c;
}

GLuint compile(GLenum type, const char* source) {
  GLuint s = glCreateShader(type);
  glShaderSource(s, 1, &source, nullptr);
  glCompileShader(s);
  GLint ok = 0;
  glGetShaderiv(s, GL_COMPILE_STATUS, &ok);
  if (!ok) {
    glDeleteShader(s);
    return 0;
  }
  return s;
}

GLuint arrayBuffer(GLuint location, const std::vector<float>& data, GLint components) {
  GLuint b = 0;
  glGenBuffers(1, &b);
  glBindBuffer(GL_ARRAY_BUFFER, b);
  glBufferData(GL_ARRAY_BUFFER, GLsizeiptr(data.size() * sizeof(float)), data.data(), GL_STATIC_DRAW);
  glEnableVertexAttribArray(location);
  glVertexAttribPointer(location, components, GL_FLOAT, GL_FALSE, 0, nullptr);
  return b;
}

}

bool Renderer::init() {
  GLuint vs = compile(GL_VERTEX_SHADER, kVertex);
  GLuint fs = compile(GL_FRAGMENT_SHADER, kFragment);
  if (!vs || !fs) return false;
  program_ = glCreateProgram();
  glAttachShader(program_, vs);
  glAttachShader(program_, fs);
  glLinkProgram(program_);
  glDeleteShader(vs);
  glDeleteShader(fs);
  GLint ok = 0;
  glGetProgramiv(program_, GL_LINK_STATUS, &ok);
  if (!ok) return false;
  uModel_ = glGetUniformLocation(program_, "u_model");
  uNormal_ = glGetUniformLocation(program_, "u_normal");
  uProjection_ = glGetUniformLocation(program_, "u_projection");
  uWeights_ = glGetUniformLocation(program_, "u_weights");
  uBase_ = glGetUniformLocation(program_, "u_base");
  uRoughness_ = glGetUniformLocation(program_, "u_roughness");
  return true;
}

bool Renderer::upload(const ModelData& model, GpuModel& out) {
  while (glGetError() != GL_NO_ERROR) {
  }
  for (const Primitive& p : model.primitives) {
    GpuPrimitive g;
    glGenVertexArrays(1, &g.vao);
    glBindVertexArray(g.vao);
    g.buffers.push_back(arrayBuffer(kPosition, p.position, 3));
    g.buffers.push_back(arrayBuffer(kNormal, p.normal, 3));
    if (!p.color.empty()) {
      g.buffers.push_back(arrayBuffer(kColor, p.color, 4));
      g.hasColor = true;
    }
    for (size_t m = 0; m < p.morphs.size(); m++) {
      g.buffers.push_back(arrayBuffer(GLuint(kMorphPosition + m), p.morphs[m].position, 3));
      g.buffers.push_back(arrayBuffer(GLuint(kMorphNormal + m), p.morphs[m].normal, 3));
      g.morphEye[m] = p.morphs[m].face;
    }
    GLuint ib = 0;
    glGenBuffers(1, &ib);
    glBindBuffer(GL_ELEMENT_ARRAY_BUFFER, ib);
    glBufferData(GL_ELEMENT_ARRAY_BUFFER, GLsizeiptr(p.index.size() * sizeof(uint32_t)), p.index.data(), GL_STATIC_DRAW);
    g.buffers.push_back(ib);
    glBindVertexArray(0);
    g.count = GLsizei(p.index.size());
    g.world = p.world;
    g.baseColor = p.baseColor;
    g.roughness = p.roughness;
    g.blend = p.blend;
    g.material = p.material;
    out.push_back(std::move(g));
  }
  if (glGetError() != GL_NO_ERROR) {
    release(out);
    return false;
  }
  return true;
}

void Renderer::release(GpuModel& model) {
  for (GpuPrimitive& g : model) {
    glDeleteVertexArrays(1, &g.vao);
    glDeleteBuffers(GLsizei(g.buffers.size()), g.buffers.data());
  }
  model.clear();
}

void Renderer::forget() { program_ = 0; }

void Renderer::drawPrimitive(const GpuPrimitive& g, const glm::mat4& matrix, const float* face, const glm::vec4& base) {
  glm::mat4 m = matrix * g.world;
  glm::mat3 n = glm::inverseTranspose(glm::mat3(m));
  glUniformMatrix4fv(uModel_, 1, GL_FALSE, glm::value_ptr(m));
  glUniformMatrix3fv(uNormal_, 1, GL_FALSE, glm::value_ptr(n));
  float w[kMaxMorphsPerPrimitive] = {0, 0, 0, 0};
  for (int i = 0; i < kMaxMorphsPerPrimitive; i++) {
    if (g.morphEye[i] >= 0) {
      w[i] = face ? face[g.morphEye[i]] : 0.0f;
    } else {
      glVertexAttrib3f(kMorphPosition + i, 0, 0, 0);
      glVertexAttrib3f(kMorphNormal + i, 0, 0, 0);
    }
  }
  glUniform4fv(uWeights_, 1, w);
  glUniform4fv(uBase_, 1, glm::value_ptr(base));
  glUniform1f(uRoughness_, g.roughness);
  if (!g.hasColor) glVertexAttrib4f(kColor, 1, 1, 1, 1);
  glBindVertexArray(g.vao);
  glDrawElements(GL_TRIANGLES, g.count, GL_UNSIGNED_INT, nullptr);
}

void Renderer::draw(const std::vector<Item>& items, const glm::mat4& projection) {
  glClearColor(0, 0, 0, 0);
  glClear(GL_COLOR_BUFFER_BIT | GL_DEPTH_BUFFER_BIT);
  if (!program_) return;
  glEnable(GL_DEPTH_TEST);
  glDisable(GL_CULL_FACE);
  glUseProgram(program_);
  glUniformMatrix4fv(uProjection_, 1, GL_FALSE, glm::value_ptr(projection));
  struct Blended {
    const Item* item;
    const GpuPrimitive* primitive;
    glm::vec4 base;
  };
  std::vector<Blended> blended;
  for (const Item& item : items) {
    for (const GpuPrimitive& g : *item.model) {
      glm::vec4 base = effectiveColor(g, item.materials);
      if (g.blend || base.a < 1.0f) blended.push_back({&item, &g, base});
      else drawPrimitive(g, item.matrix, item.face, base);
    }
  }
  std::stable_sort(blended.begin(), blended.end(),
                   [](const Blended& a, const Blended& b) { return a.item->matrix[3][2] < b.item->matrix[3][2]; });
  glEnable(GL_BLEND);
  glBlendFunc(GL_ONE, GL_ONE_MINUS_SRC_ALPHA);
  glDepthMask(GL_FALSE);
  for (const Blended& b : blended) drawPrimitive(*b.primitive, b.item->matrix, b.item->face, b.base);
  glDisable(GL_BLEND);
  glDepthMask(GL_TRUE);
  glBindVertexArray(0);
}

}
