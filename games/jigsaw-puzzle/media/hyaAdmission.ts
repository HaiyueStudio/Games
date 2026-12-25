import { HYA_IMAGE_EFFECTS_EXTENSION_ID, parseHyaImageEffects, type ParsedAnimation } from '@haiyue/animation-spec';
import { feedbackBuffers, puzzleShader, usesJigsawInput, type PuzzleShader } from './hyaShader';
import { INPUT_HEIGHT, MAP_SIZE } from './jigsawMap';

/** The puzzle host reserves separate color storage for its atlas. These bounds cover the native canvas. */
export const HYA_INTERMEDIATE_BYTE_LIMIT = 256 * 1024 * 1024;
export const HYA_BLUR_SAMPLE_LIMIT = 128 * 1024 * 1024;
export interface HyaRenderPlan { width: number; height: number; intermediateBytes: number; blurSamples: number; staticContent: boolean }

// Share a fixed pixel budget across full-screen passes. Keep the scale stable for
// the lifetime of the feedback targets, including when resizing or opening preview.
const SHADER_PIXELS_PER_FRAME = 1280 * 640 * 5;
export function shaderPlaybackLimit(shader: PuzzleShader, deviceLimit: number): number {
  const [width, height] = shader.size;
  const pixels = width * height * shader.passes.length;
  if (shader.passes.length === 1 || pixels <= SHADER_PIXELS_PER_FRAME) return deviceLimit;
  return Math.min(deviceLimit, Math.floor(Math.max(width, height) * Math.sqrt(SHADER_PIXELS_PER_FRAME / pixels)));
}

/** A conservative host promise: node effects and composites can carry their own independent tracks. */
export function hasStaticHyaContent(document: ParsedAnimation): boolean {
  return document.tracks.length === 0
    && Object.keys(document.extensions).every(id => id === HYA_IMAGE_EFFECTS_EXTENSION_ID)
    && document.nodes.every(node => !node.effects?.length && !node.composite && !Object.keys(node.extensions ?? {}).length
      && (node.start ?? 0) === 0 && (node.duration ?? document.duration) >= document.duration
      && (node.components ?? []).every(c => c.type === 'particle2d' || c.type === 'audio' || c.type === 'sprite2d' && !c.uvRectTrack));
}

/** Estimate persistent/ping-pong targets and blur taps before the host creates even its first RTT. */
export function planHyaRendering(document: ParsedAnimation, maxDimension = 4096): HyaRenderPlan {
  if (!Number.isFinite(maxDimension) || maxDimension < 1) throw new Error('HYA 设备纹理尺寸无效');
  const ratio = Math.min(1, Math.min(4096, maxDimension) / Math.max(document.canvas.width, document.canvas.height));
  const width = Math.max(1, Math.round(document.canvas.width * ratio)), height = Math.max(1, Math.round(document.canvas.height * ratio));
  const frameBytes = width * height * 4, staticContent = hasStaticHyaContent(document);
  let intermediateBytes = frameBytes * 2, blurSamples = 0; // color plus lazily prepared depth
  const shader = puzzleShader(document);
  if (shader) intermediateBytes += (shader.passes.length - 1 + feedbackBuffers(shader).size) * width * height * 8; // rgba16float
  if (shader?.passes.some(usesJigsawInput)) intermediateBytes += MAP_SIZE * INPUT_HEIGHT * 4;
  const extension = document.extensions[HYA_IMAGE_EFFECTS_EXTENSION_ID];
  if (extension) {
    const effects = parseHyaImageEffects(extension);
    for (const [stage, list] of [['content', effects.content], ['composition', effects.composition]] as const) {
      if (!list.length) continue;
      intermediateBytes += frameBytes; // one shared source snapshot per stage
      const firstMoving = list.findIndex(e => e.kind === 'displacement' && [...e.flow1, ...e.flow2].some(n => n !== 0));
      if (stage === 'content' && staticContent && (firstMoving < 0 || firstMoving > 0)) intermediateBytes += frameBytes;
      for (const effect of list) {
        intermediateBytes += 4; // pass fallback texel
        if (effect.kind === 'displacement') continue;
        const factor = effect.downsample ?? 4, pixels = Math.ceil(width / factor) * Math.ceil(height / factor);
        intermediateBytes += pixels * 4 * 3; // reduced, blurred, Gaussian horizontal scratch
        blurSamples += pixels * 2 * (2 * Math.ceil(effect.radius) + 1);
      }
    }
  }
  // Node effects share a reusable pair, while mask sources may need simultaneously live full-canvas slots.
  let hasNodeEffects = false;
  const maskSources = new Set<string>();
  const byId = new Map(document.nodes.map(node => [node.id, node]));
  for (const node of document.nodes) {
    let owner: typeof node | undefined = node;
    while (owner && !owner.effects?.length) owner = owner.parent ? byId.get(owner.parent) : undefined;
    const visuals = (node.components ?? []).filter(c => c.type === 'sprite2d' || c.type === 'shape2d' || c.type === 'path2d').length;
    if (owner?.effects?.length && visuals) hasNodeEffects = true;
    for (const effect of owner?.effects ?? []) if (effect.kind === 'blur' || effect.kind === 'drop-shadow') blurSamples += width * height * 81 * visuals;
    for (const layer of node.composite ? 'layers' in node.composite ? node.composite.layers : [node.composite] : []) maskSources.add(layer.source);
  }
  if (hasNodeEffects) intermediateBytes += frameBytes * 2;
  intermediateBytes += frameBytes * maskSources.size;
  const plan = { width, height, intermediateBytes, blurSamples, staticContent };
  if (intermediateBytes > HYA_INTERMEDIATE_BYTE_LIMIT || blurSamples > HYA_BLUR_SAMPLE_LIMIT) throw new Error(`HYA 效果超出拼图渲染预算（中间纹理 ${intermediateBytes}/${HYA_INTERMEDIATE_BYTE_LIMIT} 字节，模糊采样 ${blurSamples}/${HYA_BLUR_SAMPLE_LIMIT}）`);
  return plan;
}
