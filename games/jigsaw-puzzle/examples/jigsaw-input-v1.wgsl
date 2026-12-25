// @haiyue-jigsaw 1
// ShaderLab common WGSL. Leave iChannel3 empty on every pass using this library.
fn jigValue(x: i32, y: i32) -> f32 {
  return bitcast<f32>(pack4x8unorm(textureLoad(iChannel3, vec2i(x, y), 0)));
}
fn jigReady() -> bool {
  return all(textureDimensions(iChannel3, 0) == vec2u(512, 672)) && jigValue(0, 0) == 1.;
}
fn iPuzzleProgress() -> f32 { return jigValue(1, 0); }
fn iPieceCount() -> i32 { return i32(jigValue(2, 0)); }
fn iPuzzleMode() -> i32 { return i32(jigValue(3, 0)); }
fn iGameState() -> vec4f {
  return vec4f(jigValue(4, 0), jigValue(5, 0), jigValue(6, 0), jigValue(7, 0));
}
fn iPuzzlePointer() -> vec4f {
  return vec4f(jigValue(8, 0), jigValue(9, 0), jigValue(10, 0), jigValue(11, 0));
}
fn iPieceId(uv: vec2f) -> i32 {
  if (any(uv < vec2f(0.)) || any(uv > vec2f(1.))) { return -1; }
  let p = min(vec2i(vec2f(uv.x, 1.-uv.y)*512.), vec2i(511));
  return i32(round(255.*textureLoad(iChannel3, p+vec2i(0,160), 0).r))-1;
}
fn iPieceTransform(id: i32) -> vec4f {
  return vec4f(jigValue(id, 5), jigValue(id, 6), jigValue(id, 4), jigValue(id, 9));
}
fn iPieceUV(id: i32) -> vec2f { return vec2f(jigValue(id, 7), jigValue(id, 8)); }
fn iPiecePlaced(id: i32) -> bool { return id >= 0 && id < iPieceCount() && jigValue(id, 2) > .5; }
fn iPuzzleMask(uv: vec2f) -> f32 {
  let id = iPieceId(uv);
  if (id < 0) { return 0.; }
  return select(0., 1., iPiecePlaced(id) || (iPuzzleMode()==0 && (jigValue(id,3)>1. || iPieceCount()==1)));
}
// 0 unrelated, 1 neighboring, 2 joined.
fn iPieceConnections(a: i32, b: i32) -> i32 {
  if (min(a,b)<0 || max(a,b)>=iPieceCount() || textureLoad(iChannel3, vec2i(b,16+a),0).r<.5) { return 0; }
  return select(1,2,jigValue(a,1)==jigValue(b,1) || (iPiecePlaced(a) && iPiecePlaced(b)));
}
fn iKeyboard(code: i32) -> vec3f {
  let k = u32(jigValue(code,13));
  return vec3f(vec3u(k,k>>1u,k>>2u)&vec3u(1u));
}
fn iPuzzleEventCount() -> i32 { return i32(jigValue(14,0)); }
fn iPuzzleEvent(index: i32) -> vec4f {
  if (index < 0 || index >= iPuzzleEventCount()) { return vec4f(0.); }
  let x = ((i32(jigValue(15,0))+index)%32)*4;
  return vec4f(jigValue(x,14),jigValue(x+1,14),jigValue(x+2,14),jigValue(x+3,14));
}
