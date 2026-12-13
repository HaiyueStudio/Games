import { createHash } from 'node:crypto';
import { HYA_IMAGE_EFFECTS_EXTENSION_ID, HYA_PARTICLE_DYNAMICS_EXTENSION_ID } from '@haiyue/animation-spec';
import { encodePng } from './formats.mjs';

const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const smooth = (a, b, v) => { const t = Math.max(0, Math.min(1, (v - a) / (b - a))); return t * t * (3 - 2 * t); };

/** Offline authoring only. Cloud cutouts lower to ordinary HYA particles, not a new runtime format. */
export function addCloudMotion(document, profile, decodeImage) {
  const source = document.nodes.find(n => n.components?.some(c => c.type === 'sprite2d'));
  const artwork = document.resources.find(r => r.id === source?.components.find(c => c.type === 'sprite2d').resource);
  const effects = document.extensions?.[HYA_IMAGE_EFFECTS_EXTENSION_ID];
  const displacement = effects?.content.find(e => e.kind === 'displacement' && e.mask);
  const mask = document.resources.find(r => r.id === displacement?.mask);
  const fog = document.nodes.find(n => n.id === profile?.fogNode)?.components?.find(c => c.type === 'particle2d');
  if (profile?.version !== 1 || !artwork || !mask || !fog || !Array.isArray(profile.clouds) || profile.clouds.length < 1 || profile.clouds.length > 4) throw new Error('Invalid cloud motion authoring profile');
  const sourceBytes = Buffer.from(artwork.uri.split(',')[1], 'base64');
  if (digest(sourceBytes) !== profile.artworkSha256) throw new Error('Cloud profile does not match the source artwork');
  for (const cloud of profile.clouds) {
    if (typeof cloud.id !== 'string' || !/^[a-z0-9-]{1,32}$/.test(cloud.id) || !Array.isArray(cloud.rect) || cloud.rect.length !== 4 || !cloud.rect.every(n => Number.isFinite(n) && n >= 0 && n <= 1) || cloud.rect[0] >= cloud.rect[2] || cloud.rect[1] >= cloud.rect[3]) throw new Error('Invalid cloud region');
  }
  if (new Set(profile.clouds.map(c => c.id)).size !== profile.clouds.length) throw new Error('Duplicate cloud region');
  if (typeof decodeImage !== 'function') throw new Error('Cloud authoring requires an offline image decoder');
  const image = decodeImage(sourceBytes, 2048), paint = decodeImage(Buffer.from(mask.uri.split(',')[1], 'base64'), 2048);
  for (const decoded of [image, paint]) if (!Number.isInteger(decoded.width) || !Number.isInteger(decoded.height) || decoded.width < 1 || decoded.height < 1 || decoded.width > 2048 || decoded.height > 2048 || decoded.rgba.length !== decoded.width * decoded.height * 4) throw new Error('Invalid decoded cloud pixels');
  const { width, height } = document.canvas;
  for (const [i, cloud] of profile.clouds.entries()) {
    const [u0, v0, u1, v1] = cloud.rect, x0 = Math.floor(u0 * image.width), y0 = Math.floor(v0 * image.height);
    const w = Math.ceil(u1 * image.width) - x0, h = Math.ceil(v1 * image.height) - y0, pixels = Buffer.alloc(w * h * 4);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const sx = x + x0, sy = y + y0, at = (sy * image.width + sx) * 4, out = (y * w + x) * 4;
      const mx = Math.min(paint.width - 1, Math.floor((sx + .5) / image.width * paint.width)), my = Math.min(paint.height - 1, Math.floor((sy + .5) / image.height * paint.height));
      const luma = (image.rgba[at] * .2126 + image.rgba[at + 1] * .7152 + image.rgba[at + 2] * .0722) / 255;
      const edge = smooth(0, .09, Math.min(x / w, 1 - x / w, y / h, 1 - y / h));
      pixels.set(image.rgba.subarray(at, at + 3), out);
      // Painted coverage plus luminance keeps dark rock and branch silhouettes out of moving copies.
      pixels[out + 3] = Math.round(paint.rgba[(my * paint.width + mx) * 4] * smooth(.17, .37, luma) * edge);
    }
    const bytes = encodePng(w, h, pixels), id = 'cloud-cutout-' + cloud.id;
    document.resources.push({ id, type: 'image', uri: 'data:image/png;base64,' + bytes.toString('base64'), width: w, height: h, mimeType: 'image/png', integrity: 'sha256-' + createHash('sha256').update(bytes).digest('base64') });
    const regionWidth = (u1 - u0) * width, regionHeight = (v1 - v0) * height;
    document.nodes.push({ id: 'cloud-drift-' + cloud.id, name: 'Right drifting cloud ' + cloud.id, transform: { position: [(u0 + u1) / 2 * width, (v0 + v1) / 2 * height] }, components: [{
      type: 'particle2d', resource: id, maxParticles: 4, emissionRate: .3, burst: 0, seed: 1042 + i,
      lifetime: [9, 11], speed: [width * .004, width * .006], angle: [0, 0], gravity: [0, 0],
      startSize: [regionHeight, regionHeight], endSize: [regionHeight, regionHeight], startColor: [1, 1, 1, .34], endColor: [1, 1, 1, .34], blendMode: 'normal',
      dynamics: { version: 1, prewarm: 10, aspectRatio: regionWidth / regionHeight, opacityOverLife: [0, 0, .12, 1, .35, .72, 1, 0], sizeOverLife: [0, 1, 1, 1.035] },
    }] });
  }
  // The existing source fog remains untouched. Thin normal-blended tails linger behind both cloud banks.
  for (const [i, position] of [[.2, .67], [.67, .74]].entries()) {
    const component = structuredClone(fog);
    Object.assign(component, { maxParticles: 12, emissionRate: 1.2, seed: 3210 + i, lifetime: [5, 8], speed: [30, 60], angle: [-.08, .04], startSize: [500, 850], endSize: [500, 850], startColor: [.63, .65, .7, i ? .075 : .14], endColor: [.63, .65, .7, i ? .075 : .14], shape: 'box', shapeSize: [width * .22, height * .12], blendMode: 'normal' });
    component.dynamics = { ...component.dynamics, prewarm: 7, colorMin: [1, 1, 1, .65], colorMax: [1, 1, 1, .9], opacityOverLife: [0, 0, .14, 1, .4, .65, 1, 0], sizeOverLife: [0, .85, .4, 1, 1, 1.3] };
    document.nodes.push({ id: 'cloud-mist-' + (i ? 'right' : 'left'), name: 'Dissipating cloud mist', transform: { position: [position[0] * width, position[1] * height] }, components: [component] });
  }
  displacement.strength = .0028;
  displacement.flow1 = displacement.flow1.map(v => v * .5); displacement.flow2 = displacement.flow2.map(v => v * .5);
  if (!document.extensionsRequired.includes(HYA_PARTICLE_DYNAMICS_EXTENSION_ID)) document.extensionsRequired.push(HYA_PARTICLE_DYNAMICS_EXTENSION_ID);
  if (!document.extensionsUsed.includes(HYA_PARTICLE_DYNAMICS_EXTENSION_ID)) document.extensionsUsed.push(HYA_PARTICLE_DYNAMICS_EXTENSION_ID);
  return { feature: 'authored cloud and mist motion', detail: 'Artwork-bound cloud cutouts drift right with staggered lifetime fades. Source fog is retained, thin left/right mist tails are added, and masked branch displacement is slower and wider. This is a visual reconstruction profile, not an exact translation of an original shader.', profile: digest(Buffer.from(JSON.stringify(profile))), artworkSha256: digest(sourceBytes), cloudRegions: profile.clouds.length };
}
