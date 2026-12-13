import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { parseAnimation, encodeAnimationBinary } from '@haiyue/animation-spec';
import { addCloudMotion } from '../../scripts/wallpaper-engine/cloud-motion.mjs';
import { encodePng } from '../../scripts/wallpaper-engine/formats.mjs';
import { decodePng } from '../../../Engine/scripts/visual-regression/png.mjs';
const ID = 'org.haiyue.image-effects@1';
const fixture = () => {
  const rgba = Buffer.alloc(8 * 8 * 4, 255); rgba.fill(0, (3 * 8 + 3) * 4, (3 * 8 + 3) * 4 + 3);
  const png = encodePng(8, 8, rgba), uri = 'data:image/png;base64,' + png.toString('base64');
  const document = { format: 'haiyue-animation', version: '1.0', name: 'Cloud test', canvas: { width: 800, height: 800, coordinateSystem: 'screen-y-down' }, duration: 20, frameRate: 30, endBehavior: 'loop', extensionsUsed: [ID], extensionsRequired: [ID], resources: [{ id: 'art', type: 'image', uri }, { id: 'mask', type: 'image', uri, colorSpace: 'linear' }], nodes: [{ id: 'art', components: [{ type: 'sprite2d', resource: 'art', size: [800, 800] }] }, { id: 'fog', components: [{ type: 'particle2d', resource: 'art', maxParticles: 4, emissionRate: 1, lifetime: [1, 2], speed: [1, 2], angle: [0, 0], startSize: [10, 20], endSize: [10, 20], startColor: [1, 1, 1, 1], endColor: [1, 1, 1, 0], dynamics: { version: 1, aspectRatio: 1 } }] }], extensions: { [ID]: { version: 1, content: [{ kind: 'displacement', strength: .0016, normal: 'mask', mask: 'mask', normalScale: [1, 1], secondaryScale: 1, flow1: [.02, -.04], flow2: [-.02, -.08] }], composition: [] } } };
  const profile = { version: 1, artworkSha256: createHash('sha256').update(png).digest('hex'), fogNode: 'fog', clouds: [{ id: 'bank', rect: [0, 0, 1, 1] }] };
  return { document, profile, decode: () => ({ width: 8, height: 8, rgba }) };
};
test('cloud authoring retains original pixels/fog and emits bounded rightward copies with complete lifetime fades', () => {
  const { document, profile, decode } = fixture(), before = structuredClone(document);
  const report = addCloudMotion(document, profile, decode);
  assert.deepEqual(document.resources.slice(0, 2), before.resources);
  assert.deepEqual(document.nodes.slice(0, 2), before.nodes);
  const cloud = document.nodes.find(n => n.id === 'cloud-drift-bank').components[0];
  assert.ok(cloud.speed.every(n => n > 0)); assert.deepEqual(cloud.angle, [0, 0]); assert.equal(cloud.maxParticles, 4);
  assert.equal(cloud.blendMode, 'normal'); assert.equal(cloud.dynamics.opacityOverLife.at(-1), 0); assert.equal(cloud.dynamics.opacityOverLife[1], 0);
  const image = decodePng(Buffer.from(document.resources.at(-1).uri.split(',')[1], 'base64'));
  assert.equal(image.data[(3 * 8 + 3) * 4 + 3], 0, 'dark silhouette excluded');
  assert.equal(image.data[3], 0, 'crop boundary feathered'); assert.equal(image.data[(4 * 8 + 4) * 4 + 3], 255);
  assert.equal(document.nodes.filter(n => n.id.startsWith('cloud-mist-')).length, 2);
  assert.equal(report.artworkSha256, profile.artworkSha256);
  assert.equal(parseAnimation(encodeAnimationBinary(document)).nodes.length, 5);
});
test('cloud profiles reject a mismatched artwork, invalid crop and oversized decoded image before authoring resources', () => {
  for (const mutate of [f => { f.profile.artworkSha256 = '0'.repeat(64); }, f => { f.profile.clouds[0].rect = [.8, 0, .2, 1]; }, f => { f.decode = () => ({ width: 10000, height: 8, rgba: Buffer.alloc(4) }); }]) {
    const f = fixture(); mutate(f); const original = structuredClone(f.document);
    assert.throws(() => addCloudMotion(f.document, f.profile, f.decode)); assert.deepEqual(f.document, original);
  }
});
test('Windows offline image decoder returns bounded RGBA without integer-rounded scale factors', { skip: process.platform !== 'win32' }, async () => {
  const { decodeAuthoringImage } = await import('../../scripts/wallpaper-engine/decode-image.mjs');
  const decoded = decodeAuthoringImage(encodePng(16, 8, Buffer.alloc(16 * 8 * 4, 255)), 6);
  assert.equal(decoded.width, 6); assert.equal(decoded.height, 3); assert.equal(decoded.rgba.length, 72); assert.deepEqual([...decoded.rgba.subarray(16, 20)], [255, 255, 255, 255]);
});
