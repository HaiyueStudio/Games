import { HYA_IMAGE_EFFECTS_EXTENSION_ID, HYA_PARTICLE_DYNAMICS_EXTENSION_ID, decodeHyaDataUri, encodeHyaDataUri, parseAnimation, type ParsedAnimation } from '@haiyue/animation-spec';
import { MAX_NATIVE_HYA_BYTES, type SavedHya } from './settings';
import { checkShaderImages } from './shaderImages';
import { HYA_INTERMEDIATE_BYTE_LIMIT, planHyaRendering, shaderPlaybackLimit } from './hyaAdmission';
import { decodeWallpaper, isShaderProject, puzzleShader, SHADER_EFFECT, shaderRegistry } from './hyaShader';
import { HYA_DOCUMENT_LIMITS, hyaBuffer } from './hyaImportProtocol';

const supportedExtensions = new Set<string>([HYA_IMAGE_EFFECTS_EXTENSION_ID, HYA_PARTICLE_DYNAMICS_EXTENSION_ID, SHADER_EFFECT]);

/** Embedded native HYA with explicitly supported runtime capabilities. */
export function parseHyaWallpaper(bytes: Uint8Array): ParsedAnimation {
  if (bytes.byteLength > MAX_NATIVE_HYA_BYTES) throw new Error('HYA 动画素材超过 24 MB');
  const animation = decodeWallpaper(hyaBuffer(bytes), buffer => parseAnimation(buffer, {
    extensions: shaderRegistry(), maxInputBytes: MAX_NATIVE_HYA_BYTES, maxMetadataBytes: MAX_NATIVE_HYA_BYTES, ...HYA_DOCUMENT_LIMITS }));
  return validateHyaWallpaper(animation);
}
/** The binary parser owns the format; this host admission can reuse its validated result. */
export function validateHyaWallpaper(animation: ParsedAnimation): ParsedAnimation {
  const { maxNodes, maxResources, maxComponents } = HYA_DOCUMENT_LIMITS;
  if (animation.nodes.length > maxNodes || animation.resources.length > maxResources || animation.nodes.reduce((n, node) => n + (node.components?.length ?? 0), 0) > maxComponents) throw new Error('HYA 超出拼图文档预算');
  if (animation.extensionsRequired.some(id => !supportedExtensions.has(id)) || animation.canvas.width > 8192 || animation.canvas.height > 8192 || animation.canvas.width * animation.canvas.height > 24 * 1024 * 1024) throw new Error('不支持的 HYA 动画类型或画布尺寸');
  const shader = puzzleShader(animation);
  let particles = 0;
  for (const node of animation.nodes) for (const component of node.components ?? []) {
    if (!['shape2d', 'path2d', 'sprite2d', 'particle2d', 'audio', SHADER_EFFECT].includes(component.type)) throw new Error('HYA 素材包含暂不支持的组件：' + component.type);
    if (component.type === 'particle2d') particles += Number(component.maxParticles);
  }
  if (particles > 2048) throw new Error('HYA 粒子数量超过 2048');
  for (const resource of animation.resources) {
    if (shader && isShaderProject(resource)) continue;
    if (resource.type === 'image' && /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}$/.test(resource.uri)) continue;
    if (resource.type === 'audio' && /^data:audio\/(mpeg|mp3|ogg|wav|webm);base64,[A-Za-z0-9+/]+={0,2}$/.test(resource.uri)) continue;
    throw new Error('HYA 素材必须使用内嵌图片或音频');
  }
  const plan = planHyaRendering(animation);
  if (shader) {
    const limit = shaderPlaybackLimit(shader, 4096);
    const playback = limit < Math.max(plan.width, plan.height) ? planHyaRendering(animation, limit) : plan;
    checkShaderImages(shader, animation.resources, HYA_INTERMEDIATE_BYTE_LIMIT - playback.intermediateBytes);
  }
  return animation;
}
export function saveHyaWallpaper(bytes: Uint8Array): SavedHya {
  parseHyaWallpaper(bytes);
  return encodeSavedHya(bytes);
}
/** Worker-side serialization after the caller has already parsed and admitted these exact bytes. */
export function encodeSavedHya(bytes: Uint8Array): SavedHya {
  if (bytes.byteLength > MAX_NATIVE_HYA_BYTES) throw new Error('HYA 动画素材超过 24 MB');
  return { dataUrl: encodeHyaDataUri(bytes, 'application/vnd.haiyue.animation') };
}
export function readHyaWallpaper(data: SavedHya): ParsedAnimation {
  const decoded = decodeHyaDataUri(data.dataUrl, MAX_NATIVE_HYA_BYTES);
  if (decoded.mediaType !== 'application/vnd.haiyue.animation') throw new Error('HYA 素材媒体类型无效');
  return parseHyaWallpaper(decoded.bytes);
}
