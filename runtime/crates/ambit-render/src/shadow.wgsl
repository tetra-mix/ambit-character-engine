struct Shadow {
  // From the top left to the bottom right, in the picture that is drawn to.
  area: vec4f,
  // What of the mask is there, or from 0 to 1 for the ground.
  part: vec4f,
  // With premultiplied alpha.
  color: vec4f,
  // From one texel of the mask to the next, along the way that is blurred.
  step: vec2f,
  // In texels.
  blur: f32,
}
@group(0) @binding(0) var<uniform> shadow: Shadow;
@group(1) @binding(0) var mask: texture_2d<f32>;
@group(1) @binding(1) var between: sampler;

struct Corner {
  @builtin(position) position: vec4f,
  @location(0) at: vec2f,
}

@vertex
fn corner(@builtin(vertex_index) i: u32) -> Corner {
  let at = vec2f(f32(i & 1u), f32(i >> 1u));
  return Corner(vec4f(mix(shadow.area.xy, shadow.area.zw, at), 0.0, 1.0), mix(shadow.part.xy, shadow.part.zw, at));
}

fn covered(at: vec2f) -> f32 {
  return textureSampleLevel(mask, between, at, 0.0).r;
}

fn blurred(at: vec2f) -> f32 {
  let sigma = max(shadow.blur, 0.3);
  var sum = covered(at);
  var weights = 1.0;
  // Each of these samples is between two texels, and so takes both.
  for (var x = 1.5; x < sigma * 2.5 + 1.5; x += 2.0) {
    let weight = 2.0 * exp(-x * x / (2.0 * sigma * sigma));
    sum += weight * (covered(at + x * shadow.step) + covered(at - x * shadow.step));
    weights += 2.0 * weight;
  }
  return sum / weights;
}

@fragment
fn along(v: Corner) -> @location(0) vec4f {
  return vec4f(blurred(v.at), 0.0, 0.0, 1.0);
}

@fragment
fn cast_on(v: Corner) -> @location(0) vec4f {
  return shadow.color * blurred(v.at);
}

// Darkest in the middle, without an edge that could be seen.
@fragment
fn ground(v: Corner) -> @location(0) vec4f {
  let p = 2.0 * v.at - 1.0;
  let inside = max(1.0 - dot(p, p), 0.0);
  return shadow.color * inside * inside;
}
