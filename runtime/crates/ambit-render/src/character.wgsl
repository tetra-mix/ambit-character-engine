struct Draw {
  // From the model to the picture, and for the normals to the scene.
  position: mat4x4f,
  normal: mat3x3f,
  weights: vec4f,
  base: vec4f,
  roughness: f32,
}
@group(0) @binding(0) var<uniform> draw: Draw;

struct Vertex {
  @location(0) position: vec3f,
  @location(1) normal: vec3f,
  @location(2) color: vec4f,
  @location(3) dp0: vec3f,
  @location(4) dn0: vec3f,
  @location(5) dp1: vec3f,
  @location(6) dn1: vec3f,
  @location(7) dp2: vec3f,
  @location(8) dn2: vec3f,
  @location(9) dp3: vec3f,
  @location(10) dn3: vec3f,
}

struct Varying {
  @builtin(position) position: vec4f,
  @location(0) normal: vec3f,
  @location(1) color: vec4f,
}

@vertex
fn vertex(v: Vertex) -> Varying {
  let w = draw.weights;
  let p = v.position + w.x * v.dp0 + w.y * v.dp1 + w.z * v.dp2 + w.w * v.dp3;
  let n = v.normal + w.x * v.dn0 + w.y * v.dn1 + w.z * v.dn2 + w.w * v.dn3;
  return Varying(draw.position * vec4f(p, 1.0), draw.normal * n, v.color);
}

fn to_srgb(c: vec3f) -> vec3f {
  return select(1.055 * pow(c, vec3f(1.0 / 2.4)) - 0.055, c * 12.92, c < vec3f(0.0031308));
}

// Writes sRGB with premultiplied alpha, so the target must not convert again.
@fragment
fn fragment(v: Varying, @builtin(front_facing) front: bool) -> @location(0) vec4f {
  let n = normalize(v.normal) * select(-1.0, 1.0, front);
  let albedo = v.color.rgb * draw.base.rgb;
  let light = normalize(vec3f(-0.3, 0.6, 0.75));
  let wrap = clamp((dot(n, light) + 0.25) / 1.25, 0.0, 1.0);
  let shade = mix(0.52, 1.0, wrap) * mix(0.86, 1.0, n.y * 0.5 + 0.5);
  let halfway = normalize(light + vec3f(0.0, 0.0, 1.0));
  let rough = draw.roughness;
  let spec = pow(max(dot(n, halfway), 0.0), mix(48.0, 8.0, rough)) * 0.07 * (1.0 - 0.7 * rough);
  let c = albedo * shade * 1.12 + spec;
  let a = draw.base.a * v.color.a;
  return vec4f(to_srgb(c) * a, a);
}

// Only how much of what is behind it a character covers, for its shadow.
@fragment
fn covers(v: Varying) -> @location(0) vec4f {
  return vec4f(draw.base.a * v.color.a, 0.0, 0.0, 1.0);
}
