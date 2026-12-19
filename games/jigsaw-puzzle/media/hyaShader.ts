import { AnimationExtensionRegistry, type ParsedAnimation } from '@haiyue/animation-spec';

export const SHADER_EFFECT = 'org.haiyue.shader-effect@1';
const PROJECT_MIME = 'application/vnd.haiyue.shader-project+json';

/** The editor project is opaque round-trip data. Playback uses only the linked WGSL. */
export function isShaderProject(resource: ParsedAnimation['resources'][number]): boolean {
  return resource.type === 'binary' && resource.id === 'shaderlab-project' && resource.mimeType === PROJECT_MIME
    && resource.uri.startsWith('data:' + PROJECT_MIME + ';base64,')
    && /^[A-Za-z0-9+/]+={0,2}$/.test(resource.uri.slice(resource.uri.indexOf(',') + 1));
}

export interface PuzzleShader {
  size: [number, number];
  position?: [number, number];
  passes: [{ wgsl: string }];
  parameters: { slot: number; value: number | boolean | string }[];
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

/** This host draws a single full-canvas Image pass directly into the puzzle RTT. */
export function shaderRegistry(): AnimationExtensionRegistry {
  const extensions = new AnimationExtensionRegistry();
  extensions.register({ id: SHADER_EFFECT, validateComponent(c, context) {
    if (c.abi !== 'frame-uniforms-v1' || !pair(c.size) || !c.size.every(n => Number.isInteger(n) && n > 0 && n <= 2048)
      || c.position !== undefined && !pair(c.position)) context.fail('HYA 着色器版本或尺寸无效');
    const pass = Array.isArray(c.passes) && c.passes.length === 1 && c.passes[0];
    if (!record(pass) || pass.id !== 'image' || !Array.isArray(c.textures) || c.textures.length
      || !Array.isArray(pass.channels) || pass.channels.length !== 4 || !pass.channels.every(v => record(v) && v.kind === 'none')
      || !Array.isArray(pass.dimensions) || pass.dimensions.length !== 4 || !pass.dimensions.every(v => v === '2d'))
      return context.fail('拼图暂只支持不依赖纹理或 Buffer 的单个 Image 着色器');
    if (typeof pass.wgsl !== 'string' || !pass.wgsl.trim() || pass.wgsl.length > 1048576) context.fail('HYA 着色器代码无效或过大');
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
  return shader;
}
