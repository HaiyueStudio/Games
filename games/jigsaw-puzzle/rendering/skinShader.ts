/** Shared fullscreen geometry and sRGB output for the animated tabletop and UI. */
export const SKIN_SHADER = `
struct Light { pointer:vec2f, time:f32, aspect:f32 }
@group(0) @binding(0) var<uniform> light:Light;
struct Quad { @builtin(position) pos:vec4f, @location(0) uv:vec2f }
@vertex fn fullscreen(@builtin(vertex_index) i:u32) -> Quad {
  let uv=vec2f(f32((i<<1u)&2u),f32(i&2u));
  return Quad(vec4f(uv*vec2f(2,-2)+vec2f(-1,1),0,1),uv);
}
fn linear(c:vec3f)->vec3f { return pow(clamp(c,vec3f(0),vec3f(1)),vec3f(2.2)); }
fn hash(p:vec2f)->f32 {
  var q=fract(vec3f(p.xyx)*vec3f(.1031,.1030,.0973));
  q+=dot(q,q.yzx+33.33);
  return fract((q.x+q.y)*q.z);
}
fn noise(p:vec2f)->f32 {
  let i=floor(p); let f=fract(p); let a=f*f*(3.-2.*f);
  return mix(mix(hash(i),hash(i+vec2f(1,0)),a.x),mix(hash(i+vec2f(0,1)),hash(i+1.),a.x),a.y);
}
`;
