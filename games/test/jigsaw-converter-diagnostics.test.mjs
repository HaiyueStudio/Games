import test from 'node:test';
import assert from 'node:assert/strict';
import { particleDiagnostics, assertConversionFidelity } from '../../scripts/wallpaper-engine/diagnostics.mjs';
import { convertWallpaper } from '../../scripts/wallpaper-engine/convert.mjs';
import { encodePng } from '../../scripts/wallpaper-engine/formats.mjs';

function convert(preset, strict = false) {
  const uint = n => { const b = Buffer.alloc(4); b.writeUInt32LE(n); return b; };
  const str = s => Buffer.concat([uint(Buffer.byteLength(s)), Buffer.from(s)]);
  const png = encodePng(2, 1, Buffer.alloc(8, 255));
  const tex = Buffer.concat([Buffer.from('TEXV0005\0TEXI0001\0'), ...[0, 0, 2, 1, 2, 1, 0].map(uint), Buffer.from('TEXB0003\0'), uint(1), uint(13), uint(1), ...[2, 1, 0, 0, png.length].map(uint), png]);
  const files = Object.entries({
    'scene.json': JSON.stringify({ general: { orthogonalprojection: { width: 64, height: 64 } }, objects: [{ id: 1, image: 'image.json', origin: '32 32 0', size: '64 64' }, { id: 2, particle: 'particle.json', origin: '32 32 0' }] }),
    'image.json': JSON.stringify({ material: 'material.json' }), 'material.json': JSON.stringify({ passes: [{ textures: ['main'], blending: 'normal' }] }),
    'particle.json': JSON.stringify({ material: 'material.json', maxcount: 8, ...preset }), 'materials/main.tex': tex,
  }).map(([name, value]) => [name, Buffer.from(value)]);
  let offset = 0;
  const index = files.map(([name, bytes]) => { const entry = Buffer.concat([str(name), uint(offset), uint(bytes.length)]); offset += bytes.length; return entry; });
  return convertWallpaper(Buffer.concat([str('PKGV0008'), uint(files.length), ...index, ...files.map(([, b]) => b)]), { title: 'Particle diagnostics', file: 'scene.json' }, () => { throw Error('No external resources'); }, { strict });
}

test('converter reports every omitted extra emitter and unknown operator with source attribution', () => {
  const preset = { emitter: [{ name: 'sphererandom', rate: 1 }, { name: 'sphererandom', rate: 2 }], operator: [{ name: 'movement' }, { name: 'oscillatealpha' }] };
  const result = convert(preset);
  assert.equal(result.report.fidelity, 'partial-reconstruction');
  assert.deepEqual(result.report.omitted.map(d => d.path), ['particle.json.emitter[1]', 'particle.json.operator[1]']);
  assert.ok(result.report.omitted.every(d => d.object === 2 && d.source === 'particle.json'));
  assert.throws(() => convert(preset, true), error => error.code === 'E_WALLPAPER_CONVERSION_LOSS' && error.diagnostics.length === 2);
});

test('supported source components and sequential size operators remain strict-convertible', () => {
  const result = convert({ emitter: [{ name: 'sphererandom', rate: 1 }], renderer: [{ name: 'sprite' }], operator: [{ name: 'movement' }, { name: 'angularmovement', force: '0 0 0' }, { name: 'sizechange', startvalue: 0, endvalue: 1, endtime: .2 }, { name: 'sizechange', startvalue: 1, endvalue: .5, starttime: .2 }] }, true);
  assert.deepEqual(result.report.omitted, []);
});

test('component diagnostics cover unknown initializers/renderers and repeated unsupported semantics', () => {
  const result = particleDiagnostics({ initializer: [{ name: 'not-supported' }], renderer: [{ name: 'sprite' }, { name: 'model' }], operator: [{ name: 'alphafade' }, { name: 'alphafade' }, { name: 'angularmovement', force: '0 0 1' }] }, 'particles/preset.json', 7);
  assert.ok(result.some(d => d.path === 'particles/preset.json.initializer[0]'));
  assert.ok(result.some(d => d.feature === 'multiple particle renderers'));
  assert.ok(result.some(d => d.feature === 'repeated particle operator: alphafade'));
  assert.ok(result.some(d => d.feature === 'angular acceleration or drag'));
  assert.doesNotThrow(() => assertConversionFidelity(result, false));
});
