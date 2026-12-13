import { HYA_IMAGE_EFFECTS_EXTENSION_ID, HYA_PARTICLE_DYNAMICS_EXTENSION_ID, parseAnimation, type ParsedAnimation } from '@haiyue/animation-spec';
import { MAX_NATIVE_HYA_BYTES, type SavedHya } from './settings';

/** Embedded native HYA with explicitly supported runtime capabilities. */
export function parseHyaWallpaper(bytes: Uint8Array): ParsedAnimation {
  if (bytes.byteLength > MAX_NATIVE_HYA_BYTES) throw new Error('HYA 动画素材超过 24 MB');
  const animation = parseAnimation(bytes.slice().buffer, { maxInputBytes: MAX_NATIVE_HYA_BYTES, maxMetadataBytes: MAX_NATIVE_HYA_BYTES, maxNodes: 256, maxComponents: 512, maxResources: 32 });
  if (animation.extensionsRequired.some(id => ![HYA_IMAGE_EFFECTS_EXTENSION_ID, HYA_PARTICLE_DYNAMICS_EXTENSION_ID].includes(id as typeof HYA_IMAGE_EFFECTS_EXTENSION_ID)) || animation.canvas.width > 8192 || animation.canvas.height > 8192 || animation.canvas.width * animation.canvas.height > 24 * 1024 * 1024) throw new Error('不支持的 HYA 动画类型或画布尺寸');
  let particles = 0;
  for (const node of animation.nodes) for (const component of node.components ?? []) {
    if (!['shape2d', 'path2d', 'sprite2d', 'particle2d', 'audio'].includes(component.type)) throw new Error('HYA 素材包含暂不支持的组件：' + component.type);
    if (component.type === 'particle2d') particles += Number(component.maxParticles);
  }
  if (particles > 2048) throw new Error('HYA 粒子数量超过 2048');
  for (const resource of animation.resources) {
    if (resource.type === 'image' && /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}$/.test(resource.uri)) continue;
    if (resource.type === 'audio' && /^data:audio\/(mpeg|mp3|ogg|wav|webm);base64,[A-Za-z0-9+/]+={0,2}$/.test(resource.uri)) continue;
    throw new Error('HYA 素材必须使用内嵌图片或音频');
  }
  return animation;
}
export function saveHyaWallpaper(bytes: Uint8Array): SavedHya {
  parseHyaWallpaper(bytes);
  let binary = ''; for (let i = 0; i < bytes.length; i += 16384) binary += String.fromCharCode(...bytes.subarray(i, i + 16384));
  return { dataUrl: 'data:application/vnd.haiyue.animation;base64,' + btoa(binary) };
}
export function readHyaWallpaper(data: SavedHya): ParsedAnimation {
  const binary = atob(data.dataUrl.slice(data.dataUrl.indexOf(',') + 1));
  return parseHyaWallpaper(Uint8Array.from(binary, char => char.charCodeAt(0)));
}
