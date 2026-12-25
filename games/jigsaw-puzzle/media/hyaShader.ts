import { AnimationExtensionRegistry, type ParsedAnimation } from '@haiyue/animation-spec';

export const SHADER_EFFECT = 'org.haiyue.shader-effect@1';
const PROJECT_MIME = 'application/vnd.haiyue.shader-project+json';

/** The editor project is opaque round-trip data. Playback uses only the linked WGSL. */
export function isShaderProject(resource: ParsedAnimation['resources'][number]): boolean {
  return resource.type === 'binary' && resource.id === 'shaderlab-project' && resource.mimeType === PROJECT_MIME
    && resource.uri.startsWith('data:' + PROJECT_MIME + ';base64,')
    && /^[A-Za-z0-9+/]+={0,2}$/.test(resource.uri.slice(resource.uri.indexOf(',') + 1));
}

export type ShaderChannel = { kind: 'none' } | { kind: 'buffer'; pass: string } | { kind: 'texture'; texture: string };
export interface ShaderStage { id: string; wgsl: string; channels: ShaderChannel[] }
export interface PuzzleShader {
  size: [number, number];
  position?: [number, number];
  textures: { id: string; resources: [string] }[];
  passes: ShaderStage[];
  parameters: { slot: number; value: number | boolean | string }[];
}
/** A ShaderLab author opts in per pass. Unmarked passes keep their original four channels. */
export function usesJigsawInput(stage: ShaderStage): boolean {
  const markers = stage.wgsl.match(/^[ \t]*\/\/[ \t]*@haiyue-jigsaw\b[^\r\n]*/gm);
  if (!markers) return false;
  if (markers.length !== 1 || markers[0]!.trim() !== '// @haiyue-jigsaw 1')
    throw new Error('不支持的 HYA 拼图交互协议版本');
  if (stage.channels[3]?.kind !== 'none') throw new Error('HYA 拼图交互需要空闲的 iChannel3');
  return true;
}
const record = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const pair = (v: unknown): v is number[] => Array.isArray(v) && v.length === 2 && v.every(Number.isFinite);
const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(Math.fround(v));

function validValue(p: Record<string, unknown>, v: unknown): boolean {
  if (p.kind === 'bool') return typeof v === 'boolean';
  if (p.kind === 'color') return typeof v === 'string' && /^#[\da-f]{6}$/i.test(v);
  return p.kind === 'float' && finite(p.min) && finite(p.max) && p.min < p.max && finite(p.step) && p.step > 0
    && finite(v) && v >= p.min && v <= p.max;
}

const PASS_ORDER = ['buffer-a', 'buffer-b', 'buffer-c', 'buffer-d', 'image'];
const validId = (v: unknown): v is string => typeof v === 'string' && /^[\w.-]{1,160}$/.test(v);

/** The Image output is the puzzle RTT. Only self/forward references require a previous frame. */
export function feedbackBuffers(shader: PuzzleShader): Set<string> {
  const rendered = new Set<string>(), feedback = new Set<string>();
  for (const stage of shader.passes) {
    for (const input of stage.channels) if (input.kind === 'buffer' && !rendered.has(input.pass)) feedback.add(input.pass);
    rendered.add(stage.id);
  }
  return feedback;
}

/** The pinned spec predates the HYA v3 "continue" end tag (3). Only adapt the sixth
 * numeric field of ShaderLab's compact header. The public parser validates the whole
 * envelope, and the original bytes remain intact for saving and re-export. */
export function decodeWallpaper(buffer: ArrayBuffer, decode: (bytes: ArrayBuffer) => ParsedAnimation): ParsedAnimation {
  if (buffer.byteLength < 64) return decode(buffer);
  const header = new DataView(buffer);
  if (header.getUint32(0, true) !== 0x31415948 || header.getUint32(4, true) !== 3 || header.getUint32(8, true) !== 48) return decode(buffer);
  const prefix = new TextDecoder().decode(new Uint8Array(buffer, 48, Math.min(160, buffer.byteLength - 48)));
  const match = /^\[\[(?:[\d.eE+-]+,){5}3(?=,\[)/.exec(prefix);
  if (!match) return decode(buffer);
  const temporary = buffer.slice(0);
  new Uint8Array(temporary)[48 + match[0].length - 1] = 48; // ASCII '0' (loop) for the legacy parser only
  const document = decode(temporary);
  if (document.extensionsRequired.length !== 1 || document.extensionsRequired[0] !== SHADER_EFFECT || !puzzleShader(document))
    throw new Error('仅独立 HYA 着色器支持连续播放');
  return Object.assign({}, document, { backingBuffer: buffer, continuousShader: true });
}

export function shaderRegistry(): AnimationExtensionRegistry {
  const extensions = new AnimationExtensionRegistry();
  extensions.register({ id: SHADER_EFFECT, validateComponent(c, context) {
    if (c.abi !== 'frame-uniforms-v1' || !pair(c.size) || !c.size.every(n => Number.isInteger(n) && n > 0 && n <= 2048)
      || c.position !== undefined && !pair(c.position)) context.fail('HYA 着色器版本或尺寸无效');
    if (!Array.isArray(c.textures) || c.textures.length > 20 || !Array.isArray(c.passes) || c.passes.length < 1 || c.passes.length > 5)
      return context.fail('HYA 着色器纹理或通道数量无效');
    const textures = new Set<string>(), stages = new Set<string>();
    for (const texture of c.textures) {
      if (!record(texture) || !validId(texture.id) || textures.has(texture.id) || texture.dimension !== '2d'
        || !Array.isArray(texture.resources) || texture.resources.length !== 1 || !validId(texture.resources[0]))
        return context.fail('HYA 着色器仅支持内嵌二维纹理');
      textures.add(texture.id);
    }
    let previous = -1, codeSize = 0;
    for (const pass of c.passes) {
      if (!record(pass) || typeof pass.id !== 'string' || PASS_ORDER.indexOf(pass.id) <= previous
        || !Array.isArray(pass.channels) || pass.channels.length !== 4
        || !Array.isArray(pass.dimensions) || pass.dimensions.length !== 4 || !pass.dimensions.every(v => v === '2d'))
        return context.fail('HYA 着色器通道顺序或维度无效');
      previous = PASS_ORDER.indexOf(pass.id); stages.add(pass.id);
      if (typeof pass.wgsl !== 'string' || !pass.wgsl.trim() || pass.wgsl.length > 1048576 || (codeSize += pass.wgsl.length) > 2097152)
        return context.fail('HYA 着色器代码无效或过大');
    }
    if (!stages.has('image')) return context.fail('HYA 着色器缺少 Image 输出');
    for (const pass of c.passes) for (const input of pass.channels) {
      if (!record(input) || !(input.kind === 'none'
        || input.kind === 'texture' && validId(input.texture) && textures.has(input.texture)
        || input.kind === 'buffer' && validId(input.pass) && input.pass !== 'image' && stages.has(input.pass)))
        return context.fail('HYA 着色器引用了无效的纹理或 Buffer');
    }
    if (!Array.isArray(c.parameters) || c.parameters.length > 8 || !Array.isArray(c.presets) || c.presets.length > 20)
      return context.fail('HYA 着色器参数无效');
    const slots = new Map<number, Record<string, unknown>>();
    for (const p of c.parameters) {
      if (!record(p) || typeof p.slot !== 'number' || !Number.isInteger(p.slot) || p.slot < 0 || p.slot > 7 || slots.has(p.slot))
        return context.fail('HYA 着色器参数槽无效');
      if (typeof p.name !== 'string' || !p.name.length || p.name.length > 60 || !validValue(p, p.value) || !validValue(p, p.initial))
        return context.fail('HYA 着色器参数值无效');
      slots.set(p.slot, p);
    }
    const names = new Set<string>();
    for (const preset of c.presets) {
      if (!record(preset) || typeof preset.name !== 'string' || !preset.name.length || preset.name.length > 60
        || names.has(preset.name) || !record(preset.values)) return context.fail('HYA 着色器预设无效或重名');
      names.add(preset.name);
      for (const [slot, value] of Object.entries(preset.values)) {
        const parameter = slots.get(Number(slot));
        if (!/^[0-7]$/.test(slot) || !parameter || !validValue(parameter, value)) return context.fail('HYA 着色器预设参数无效');
      }
    }
  } });
  return extensions;
}

export function boundTextures(shader: PuzzleShader) {
  const used = new Set<string>();
  for (const pass of shader.passes) for (const input of pass.channels)
    if (input.kind === 'texture') used.add(input.texture);
  return shader.textures.filter(texture => used.has(texture.id));
}

export function puzzleShader(document: ParsedAnimation): PuzzleShader | undefined {
  const node = document.nodes.find(n => n.components?.some(c => c.type === SHADER_EFFECT));
  if (!node) return;
  const shader = node.components![0] as unknown as PuzzleShader;
  const { width, height } = document.canvas;
  if (document.nodes.length !== 1 || node.components!.length !== 1 || node.effects?.length || node.composite
    || document.tracks.length || Object.keys(document.extensions).length || node.transform || node.start || node.duration !== undefined && node.duration < document.duration
    || shader.size[0] !== width || shader.size[1] !== height
    || shader.position && (shader.position[0] !== width / 2 || shader.position[1] !== height / 2))
    throw new Error('拼图只支持铺满画布的独立 HYA 着色器');
  for (const stage of shader.passes) usesJigsawInput(stage);
  for (const texture of shader.textures) {
    if (!document.resources.some(r => r.type === 'image' && r.id === texture.resources[0]))
      throw new Error('HYA 着色器缺少内嵌图片：' + texture.resources[0]);
  }
  return shader;
}
