import test from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { readFileSync, existsSync } from 'node:fs';
import { encodeAnimationBinary, parseAnimation, HYA_IMAGE_EFFECTS_EXTENSION_ID as ID } from '@haiyue/animation-spec';
registerHooks({ resolve(specifier, context, next) { return next(/^\.{1,2}\//.test(specifier) && !/\.[a-z0-9]+$/i.test(specifier) ? `${specifier}.ts` : specifier, context); } });
const { planHyaRendering, hasStaticHyaContent, HYA_INTERMEDIATE_BYTE_LIMIT, HYA_BLUR_SAMPLE_LIMIT } = await import('../jigsaw-puzzle/media/hyaAdmission.ts');
const { HyaImportClient } = await import('../jigsaw-puzzle/media/HyaImportClient.ts');
const { HyaWallpaper } = await import('../jigsaw-puzzle/media/HyaWallpaper.ts');
const { runHyaImportTask, hyaImportTransfers } = await import('../jigsaw-puzzle/media/hyaImportTask.ts');
const { createPuzzle } = await import('../jigsaw-puzzle/rules/model.ts');
const { captureJigsawSave } = await import('../jigsaw-puzzle/save/saveState.ts');
const { encodePng } = await import('../../scripts/wallpaper-engine/formats.mjs');
const { createAuditGpuDevice, getAuditGpuDeviceState } = await import('../../../Engine/scripts/benchmark/real-renderer-audit-device.mjs');
const pixels = Buffer.from([0, 0, 255, 255]);
const resource = { id: 'art', type: 'image', uri: 'data:image/png;base64,' + encodePng(1, 1, pixels).toString('base64') };
const fixture = () => ({ format: 'haiyue-animation', version: '1.0', canvas: { width: 4096, height: 2304, coordinateSystem: 'screen-y-down' }, duration: 4, frameRate: 30, nodes: [{ id: 'art', components: [{ type: 'sprite2d', resource: 'art', size: [4096, 2304] }] }], resources: [resource] });
const withEffects = (document, content, composition = []) => Object.assign(document, { extensionsUsed: [ID], extensionsRequired: [ID], extensions: { [ID]: { version: 1, content, composition } } });
const request = (operation, payload, id = 1) => ({ version: 1, id, operation, ...payload });
const bytes = document => new Uint8Array(encodeAnimationBinary(document));
const saved = () => captureJigsawSave(createPuzzle(2, 3, 1.5, true, 1042), 1042, { width: 90, height: 60, dataUrl: 'data:image/png;base64,AAAA' });

test('native admission rejects aggregate targets and blur work while retaining ordinary 4K contrast/displacement/bloom', () => {
  const normal = { ...resource, id: 'normal', colorSpace: 'linear' };
  const document = fixture(); document.resources.push(normal);
  const moving = { kind: 'displacement', normal: 'normal', strength: .0016, normalScale: [1, 1], secondaryScale: 1.333, flow1: [.02, 0], flow2: [-.02, 0] };
  withEffects(document, [{ kind: 'local-contrast', strength: .38, radius: 6 }, moving], [{ kind: 'bloom', strength: 1.23, threshold: .51, radius: 6, downsample: 8 }]);
  const plan = planHyaRendering(parseAnimation(document));
  assert.equal(plan.width, 4096); assert.equal(plan.height, 2304); assert.ok(plan.intermediateBytes < HYA_INTERMEDIATE_BYTE_LIMIT); assert.ok(plan.blurSamples < HYA_BLUR_SAMPLE_LIMIT);
  const extreme = withEffects(fixture(), Array.from({ length: 8 }, () => ({ kind: 'local-contrast', strength: 1, radius: 128, downsample: 1 })), Array.from({ length: 8 }, () => ({ kind: 'bloom', strength: 1, threshold: .5, radius: 128, downsample: 1 })));
  assert.throws(() => planHyaRendering(parseAnimation(extreme)), /渲染预算/);
  const rejected = runHyaImportTask(request('import', { bytes: bytes(extreme).buffer })); assert.equal(rejected.ok, false); assert.match(rejected.error, /渲染预算/);
});
test('static-content promise excludes node effects and composites including independent tracks', () => {
  const plain = fixture(); assert.equal(hasStaticHyaContent(parseAnimation(plain)), true);
  plain.nodes[0].effects = [{ kind: 'opacity', opacity: 0, opacityTrack: { times: [0, 1], values: [0, 1], valueSize: 1, interpolation: 'linear' } }];
  assert.equal(hasStaticHyaContent(parseAnimation(plain)), false);
  delete plain.nodes[0].effects; plain.nodes.push({ id: 'mask', components: [{ type: 'sprite2d', resource: 'art', size: [4096, 2304] }] });
  plain.nodes[0].composite = { kind: 'mask', source: 'mask', mode: 'alpha', expansionTrack: { times: [0, 1], values: [0, 2], valueSize: 1, interpolation: 'linear' } };
  assert.equal(hasStaticHyaContent(parseAnimation(plain)), false);
});
test('oversized native effects are rejected before the first host GPU allocation', async () => {
  const extreme = parseAnimation(withEffects(fixture(), Array.from({ length: 8 }, () => ({ kind: 'local-contrast', strength: 1, radius: 128, downsample: 1 }))));
  const device = createAuditGpuDevice(), audit = getAuditGpuDeviceState(device);
  await assert.rejects(HyaWallpaper.load({ device }, extreme, new AbortController().signal), /渲染预算/);
  assert.equal(audit.getCallCount('device.createTexture'), 0); assert.equal(audit.getCallCount('device.createBuffer'), 0);
});
test('worker import retains the single parsed native document and exact source; restore/export preserve embedded media', () => {
  const source = bytes(fixture()), imported = runHyaImportTask(request('import', { bytes: source.buffer }));
  assert.equal(imported.ok, true); assert.equal(imported.result.kind, 'animation'); assert.equal(imported.result.document.source, 'binary');
  assert.deepEqual(Buffer.from(imported.result.animation.dataUrl.split(',')[1], 'base64'), Buffer.from(source));
  assert.deepEqual(hyaImportTransfers(imported), [imported.result.document.backingBuffer]);
  const data = saved(); data.animation = imported.result.animation;
  const exported = runHyaImportTask(request('export', { saved: data })); assert.equal(exported.ok, true);
  const restored = runHyaImportTask(request('import', { bytes: exported.result.bytes }));
  assert.equal(restored.ok, true); assert.equal(restored.result.kind, 'puzzle'); assert.deepEqual(restored.result.saved, data); assert.equal(restored.result.document.canvas.width, 4096);
  const direct = runHyaImportTask(request('restore', { animation: data.animation })); assert.equal(direct.ok, true); assert.equal(direct.result.document.canvas.height, 2304);
});
test('worker rejects malformed or excessive payloads before decoding and bounds error text', () => {
  assert.throws(() => runHyaImportTask({ version: 2, id: 1, operation: 'import' }), /协议/);
  assert.throws(() => runHyaImportTask({ version: 1, id: Infinity, operation: 'import' }), /协议/);
  for (const input of [request('import', { bytes: new Uint8Array(8) }), request('restore', { animation: { dataUrl: 'https://example.invalid' } }), request('export', { saved: {} })]) {
    const result = runHyaImportTask(input); assert.equal(result.ok, false); assert.ok(result.error.length <= 400);
  }
});
class FakeWorker {
  onmessage = null; onerror = null; onmessageerror = null; terminated = 0;
  postMessage(message, transfers) { this.message = message; this.transfers = transfers; this.late = this.onmessage; }
  terminate() { this.terminated++; }
  reply(response) { this.onmessage?.({ data: response }); }
}
test('worker client transfers input, rejects superseded jobs and ignores late replies after cancellation', async () => {
  const workers = [], client = new HyaImportClient(() => { const w = new FakeWorker(); workers.push(w); return w; });
  const first = client.import(bytes(fixture()), new AbortController().signal); const firstRejected = assert.rejects(first, error => error.name === 'AbortError');
  const second = client.import(bytes(fixture()), new AbortController().signal); await firstRejected;
  assert.equal(workers[0].terminated, 1); assert.deepEqual(workers[1].transfers, [workers[1].message.bytes]);
  workers[0].late({ data: runHyaImportTask(workers[0].message) });
  workers[1].reply(runHyaImportTask(workers[1].message)); assert.equal((await second).kind, 'animation'); assert.equal(workers[1].terminated, 1);
  client.destroy(); await assert.rejects(client.import(bytes(fixture()), new AbortController().signal), error => error.name === 'AbortError'); assert.equal(workers.length, 2);
});
test('worker client terminates on abort, startup/post failures, timeout and corrupt replies without a parser fallback', async () => {
  const controller = new AbortController(), worker = new FakeWorker(), client = new HyaImportClient(() => worker);
  const pending = client.import(bytes(fixture()), controller.signal); controller.abort(); await assert.rejects(pending, error => error.name === 'AbortError'); assert.equal(worker.terminated, 1);
  await assert.rejects(new HyaImportClient(() => { throw new Error('disabled'); }).import(bytes(fixture()), new AbortController().signal), /专用 worker/);
  const failed = new FakeWorker(); failed.postMessage = () => { throw new Error('clone failed'); };
  await assert.rejects(new HyaImportClient(() => failed).import(bytes(fixture()), new AbortController().signal), /clone failed/); assert.equal(failed.terminated, 1);
  const timed = new FakeWorker(); await assert.rejects(new HyaImportClient(() => timed, 5).import(bytes(fixture()), new AbortController().signal), /超时/); assert.equal(timed.terminated, 1);
  const corrupt = new FakeWorker(), corruptJob = new HyaImportClient(() => corrupt).import(bytes(fixture()), new AbortController().signal); corrupt.reply({ version: 2, id: 1, operation: 'import', ok: true }); await assert.rejects(corruptJob, /协议/); assert.equal(corrupt.terminated, 1);
  const reentrantAbort = new AbortController(), lateWorker = new FakeWorker(), lateClient = new HyaImportClient(() => { reentrantAbort.abort(); return lateWorker; });
  await assert.rejects(lateClient.import(bytes(fixture()), reentrantAbort.signal), error => error.name === 'AbortError'); assert.equal(lateWorker.terminated, 1); assert.equal(lateWorker.message, undefined);
});
test('oversized bytes and saved data URLs never construct a worker', async () => {
  let workers = 0; const client = new HyaImportClient(() => { workers++; return new FakeWorker(); });
  await assert.rejects(client.import(new Uint8Array(60 * 1024 * 1024 + 1), new AbortController().signal), /60 MB/);
  await assert.rejects(client.restore({ dataUrl: 'x'.repeat(34 * 1024 * 1024 + 1) }, new AbortController().signal), /预算/);
  assert.equal(workers, 0);
});

const sample = new URL('../../artifacts/wallpaper-engine/2020800180/仙境-4K-clouds.hya', import.meta.url);
test('private 4K cloud sample stays within host working budgets when present', { skip: !existsSync(sample) }, () => {
  const result = runHyaImportTask(request('import', { bytes: Uint8Array.from(readFileSync(sample)).buffer }));
  assert.equal(result.ok, true); const plan = planHyaRendering(result.result.document); assert.equal(plan.width, 4096); assert.ok(plan.intermediateBytes < HYA_INTERMEDIATE_BYTE_LIMIT); assert.ok(plan.blurSamples < HYA_BLUR_SAMPLE_LIMIT);
});
