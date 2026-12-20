import { AnimationExtensionRegistry, encodeAnimationBinary } from '@haiyue/animation-spec';
import { encodePng } from '../../../../scripts/wallpaper-engine/formats.mjs';

const type = 'org.haiyue.shader-effect@1', mimeType = 'application/vnd.haiyue.shader-project+json';
const wgsl = `
@group(0) @binding(0) var<uniform> frame: array<vec4f, 17>;
@vertex fn hy_vertex(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f {
  return vec4f(array<vec2f, 3>(vec2f(-1,-1),vec2f(3,-1),vec2f(-1,3))[i],0,1);
}
@fragment fn hy_fragment(@builtin(position) p: vec4f) -> @location(0) vec4f {
  if (p.x < 16) { return vec4f(abs(frame[2].zw) / frame[0].xy, select(0., 1., frame[2].z > 0), 1.); }
  if (p.x < 32) { return vec4f(frame[2].xy / frame[0].xy, select(0., 1., frame[2].z > 0), 1.); }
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

/** Small, deterministic ShaderLab graph with two images, feedback and four ordered Buffers. */
export function feedbackShaderFixture(change = () => {}, endTag = 3) {
  const bytes = shaderFixture((shader, doc) => {
    doc.duration = .25;
    const input = pass => ({ kind: 'buffer', pass });
    const image = texture => ({ kind: 'texture', texture });
    for (const [id, value] of [['red', 64], ['blue', 128]]) {
      doc.resources.push({ id, type: 'image', mimeType: 'image/png', uri: 'data:image/png;base64,' +
        encodePng(1, 1, Buffer.from([value, 0, 0, 255])).toString('base64') });
      shader.textures.push({ id, dimension: '2d', resources: [id] });
    }
    const header = wgsl.slice(0, wgsl.indexOf('@fragment')) + [0,1,2,3].map(i =>
      '@group(2) @binding(' + (i+1) + ') var tex' + i + ': texture_2d<f32>;').join('\n');
    const stage = (id, inputs, body) => ({
      id, dimensions: Array(4).fill('2d'), channels: Array.from({ length: 4 }, (_, i) => inputs[i] ?? { kind: 'none' }),
      wgsl: header + '@fragment fn hy_fragment() -> @location(0) vec4f { ' + body + ' }',
    });
    const read = i => 'textureLoad(tex'+i+', vec2i(0), 0)';
    shader.passes = [
      stage('buffer-a', [image('red'), image('blue'), input('buffer-a')],
        'return vec4f('+read(0)+'.r, min(0.75, '+read(2)+'.g + 0.03125), '+read(1)+'.r, 1.);'),
      stage('buffer-b', [input('buffer-a')], 'return '+read(0)+';'),
      stage('buffer-c', [input('buffer-b')], 'return '+read(0)+';'),
      stage('buffer-d', [input('buffer-c')], 'return '+read(0)+';'),
      stage('image', ['buffer-a','buffer-b','buffer-c','buffer-d'].map(input),
        'return vec4f('+read(0)+'.r, '+read(3)+'.g, '+read(2)+'.b, '+read(1)+'.a);'),
    ];
    change(shader, doc);
  });
  // The pinned encoder knows only tags 0..2. Reproduce the newer writer's appended tag.
  const raw = Buffer.from(bytes);
  const offset = raw.indexOf(',0,[', 48);
  if (offset < 0 || offset > 160) throw new Error('Unexpected HYA metadata layout');
  raw[offset + 1] = 48 + endTag;
  return bytes;
}
