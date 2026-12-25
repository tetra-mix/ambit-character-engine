// The same shading as kVertex and kFragment in ../renderer.cpp. Change both together.
// Run tools/build_shaders.sh after a change. It writes character.glsl.h.
@module character

@vs vs
layout(binding = 0) uniform vs_params {
  mat4 u_model;
  mat4 u_normal;
  mat4 u_projection;
  vec4 u_weights;
};
in vec3 a_position;
in vec3 a_normal;
in vec4 a_color;
in vec3 a_dp0;
in vec3 a_dn0;
in vec3 a_dp1;
in vec3 a_dn1;
in vec3 a_dp2;
in vec3 a_dn2;
in vec3 a_dp3;
in vec3 a_dn3;
out vec3 v_normal;
out vec4 v_color;
void main() {
  vec4 w = u_weights;
  vec3 p = a_position + w.x * a_dp0 + w.y * a_dp1 + w.z * a_dp2 + w.w * a_dp3;
  vec3 n = a_normal + w.x * a_dn0 + w.y * a_dn1 + w.z * a_dn2 + w.w * a_dn3;
  v_normal = mat3(u_normal) * n;
  v_color = a_color;
  gl_Position = u_projection * u_model * vec4(p, 1.0);
}
@end

@fs fs
layout(binding = 1) uniform fs_params {
  vec4 u_base;
  float u_roughness;
};
in vec3 v_normal;
in vec4 v_color;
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
@end

@program program vs fs
