import { AnimationExtensionRegistry, encodeAnimationBinary } from '@haiyue/animation-spec';

const type = 'org.haiyue.shader-effect@1', mimeType = 'application/vnd.haiyue.shader-project+json';
const wgsl = `
@group(0) @binding(0) var<uniform> frame: array<vec4f, 17>;
@vertex fn hy_vertex(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f {
  return vec4f(array<vec2f, 3>(vec2f(-1,-1),vec2f(3,-1),vec2f(-1,3))[i],0,1);
}
@fragment fn hy_fragment(@builtin(position) p: vec4f) -> @location(0) vec4f {
  if (p.x < 16) { return vec4f(abs(frame[2].zw) / frame[0].xy, select(0., 1., frame[2].z > 0), 1.); }
  return vec4f(p.x / frame[0].x, frame[9].x, fract(frame[0].w), 1);
}`;

export function shaderFixture(change = () => {}) {
  const extensions = new AnimationExtensionRegistry();
  extensions.register({ id: type }); // Fixture writer also permits malformed inputs for rejection tests.
  const component = { type, abi: 'frame-uniforms-v1', size: [640, 320], position: [320, 160],
    parameters: [{ slot: 0, name: 'Green', kind: 'float', value: .75, initial: .5, min: 0, max: 1, step: .01 }],
    presets: [], textures: [], passes: [{ id: 'image', wgsl, channels: Array.from({ length: 4 }, () => ({ kind: 'none' })), dimensions: Array(4).fill('2d') }] };
  const document = { format: 'haiyue-animation', version: '1.0', duration: 60, frameRate: 60, endBehavior: 'loop',
    canvas: { width: 640, height: 320, coordinateSystem: 'screen-y-down' }, extensionsRequired: [type], extensionsUsed: [type],
    nodes: [{ id: 'shader-effect', components: [component] }], resources: [{ type: 'binary', id: 'shaderlab-project', mimeType, uri: 'data:' + mimeType + ';base64,e30=' }] };
  change(component, document);
  return encodeAnimationBinary(document, { extensions });
}
