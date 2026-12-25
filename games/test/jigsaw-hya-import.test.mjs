import test from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { readFileSync, existsSync } from 'node:fs';
import { feedbackShaderFixture, shaderFixture } from './fixtures/jigsaw/shader-hya.mjs';
import { AnimationExtensionRegistry, encodeAnimationBinary, parseAnimation, HYA_IMAGE_EFFECTS_EXTENSION_ID as ID } from '@haiyue/animation-spec';
registerHooks({ resolve(specifier, context, next) { return next(/^\.{1,2}\//.test(specifier) && !/\.[a-z0-9]+$/i.test(specifier) ? `${specifier}.ts` : specifier, context); } });
const { planHyaRendering, shaderPlaybackLimit, hasStaticHyaContent, HYA_INTERMEDIATE_BYTE_LIMIT, HYA_BLUR_SAMPLE_LIMIT } = await import('../jigsaw-puzzle/media/hyaAdmission.ts');
const { HyaImportClient } = await import('../jigsaw-puzzle/media/HyaImportClient.ts');
const { HyaWallpaper } = await import('../jigsaw-puzzle/media/HyaWallpaper.ts');
const { PuzzleShaderPass } = await import('../jigsaw-puzzle/media/PuzzleShaderPass.ts');
const { checkShaderImages } = await import('../jigsaw-puzzle/media/shaderImages.ts');
const { runHyaImportTask, hyaImportTransfers } = await import('../jigsaw-puzzle/media/hyaImportTask.ts');
const { decodePuzzleHya, JIGSAW_HYA_EXTENSION } = await import('../jigsaw-puzzle/save/hya.ts');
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
  assert.equal(imported.result.document.backingBuffer, source.buffer, 'worker must reuse its transferred buffer');
  const data = saved(); data.animation = imported.result.animation;
  const exported = runHyaImportTask(request('export', { saved: data })); assert.equal(exported.ok, true);
  const restored = runHyaImportTask(request('import', { bytes: exported.result.bytes }));
  assert.equal(restored.ok, true); assert.equal(restored.result.kind, 'puzzle'); assert.deepEqual(restored.result.saved, data); assert.equal(restored.result.document.canvas.width, 4096);
  const direct = runHyaImportTask(request('restore', { animation: data.animation })); assert.equal(direct.ok, true); assert.equal(direct.result.document.canvas.height, 2304);
});
test('a subview never imports or transfers bytes outside the supplied HYA', () => {
  const source = bytes(fixture()), padded = new Uint8Array(source.length + 8);
  padded.set(source, 4);
  const decoded = decodePuzzleHya(padded.subarray(4, -4));
  assert.equal(decoded.document.backingBuffer.byteLength, source.length);
  assert.deepEqual(new Uint8Array(decoded.document.backingBuffer), source);
});
test('outer puzzle save and native documents share parser limits', () => {
  const extensions = new AnimationExtensionRegistry();
  extensions.register({ id: JIGSAW_HYA_EXTENSION });
  const doc = { ...fixture(), extensionsUsed: [JIGSAW_HYA_EXTENSION], extensionsRequired: [JIGSAW_HYA_EXTENSION],
    extensions: { [JIGSAW_HYA_EXTENSION]: saved() }, nodes: Array.from({ length: 257 }, (_, i) => ({ id: 'node' + i })) };
  const result = runHyaImportTask(request('import', { bytes: encodeAnimationBinary(doc, { extensions }) }));
  assert.equal(result.ok, false);
  assert.match(result.error, /node/i);
});
test('ShaderLab Image survives worker import, save restore and puzzle export with exact project bytes', () => {
  const bytes = shaderFixture(), imported = runHyaImportTask(request('import', { bytes }));
  assert.equal(imported.ok, true, imported.error);
  const { document, animation } = imported.result;
  assert.equal(hasStaticHyaContent(document), false);
  assert.deepEqual(Buffer.from(animation.dataUrl.split(',')[1], 'base64'), Buffer.from(bytes));
  const restored = runHyaImportTask(request('restore', { animation }));
  assert.equal(restored.ok, true, restored.error);
  assert.deepEqual(restored.result.document.nodes, document.nodes);
  const exported = runHyaImportTask(request('export', { saved: { ...saved(), animation } }));
  assert.equal(exported.ok, true, exported.error);
  const reopened = runHyaImportTask(request('import', { bytes: exported.result.bytes }));
  assert.equal(reopened.ok, true, reopened.error);
  assert.deepEqual(reopened.result.saved.animation, animation);
  assert.deepEqual(reopened.result.document.resources, document.resources);
});
const { JigsawInput, previewPoint, events } = await import('../jigsaw-puzzle/media/JigsawInput.ts');
const { buildJigsawMap, MAP_SIZE, STATE_ROWS, MAX_PIECES, INPUT_HEIGHT } = await import('../jigsaw-puzzle/media/jigsawMap.ts');
const { puzzleProgress, snapGroup } = await import('../jigsaw-puzzle/rules/model.ts');

test('jigsaw channel is opt-in per pass, validated and charged exactly once', () => {
  const mark = '// @haiyue-jigsaw 1\n';
  const fixture = comment => shaderFixture(c => { c.passes[0].wgsl = comment + c.passes[0].wgsl; });
  const size = data => planHyaRendering(decodePuzzleHya(new Uint8Array(data)).document).intermediateBytes;
  assert.equal(size(fixture(mark)) - size(fixture('')), MAP_SIZE * INPUT_HEIGHT * 4);
  for (const bytes of [fixture('// @haiyue-jigsaw 2\n'), fixture(mark+mark), feedbackShaderFixture(c => {
    c.passes[0].wgsl = mark + c.passes[0].wgsl;
    c.passes[0].channels[3] = { kind: 'buffer', pass: 'buffer-a' };
  })]) {
    const response = runHyaImportTask(request('import', { bytes }));
    assert.equal(response.ok, false); assert.match(response.error, /拼图交互/);
  }
  const example = readFileSync(new URL('../jigsaw-puzzle/examples/star-circuit.hya', import.meta.url));
  const imported = runHyaImportTask(request('import', { bytes: Uint8Array.from(example).buffer }));
  assert.ok(imported.ok, imported.error);
  const savedPuzzle = { ...saved(), animation: imported.result.animation };
  const exported = runHyaImportTask(request('export', { saved: savedPuzzle }));
  assert.ok(exported.ok, exported.error);
  const restored = runHyaImportTask(request('import', { bytes: exported.result.bytes }));
  assert.ok(restored.ok, restored.error);
  assert.match(restored.result.document.nodes[0].components[0].passes[0].wgsl, /@haiyue-jigsaw 1/);
  assert.equal(restored.result.saved.animation.dataUrl, savedPuzzle.animation.dataUrl);
});

test('source ID maps cover tabs, impact glass, spherical seams and poles with the exact neighbors', () => {
  for (const [cut, count] of [['classic', 144], ['glass', 144], ['sphere', 32], ['sphere', 42], ['sphere', 92]]) {
    const puzzle = createPuzzle(12, 12, 1.6, false, 1042, cut, undefined, { count, guided: true, yaw: 0, pitch: 0 });
    const map = buildJigsawMap(puzzle), pixels = map.subarray(MAX_PIECES * MAP_SIZE * 4);
    const ids = new Set();
    for (let i = 0; i < pixels.length; i += 4) ids.add(pixels[i]);
    assert.equal(ids.size, count); assert.ok(!ids.has(0));
    const at = (u, v) => pixels[4 * (Math.min(MAP_SIZE-1, Math.floor(v*MAP_SIZE))*MAP_SIZE + Math.min(MAP_SIZE-1, Math.floor(u*MAP_SIZE)))] - 1;
    for (const piece of puzzle.pieces) {
      if (piece.face) {
        const n = piece.face.normal;
        assert.equal(at(.5+Math.atan2(n.x,n.z)/(2*Math.PI), .5+Math.asin(n.y)/Math.PI), piece.id);
      }
      for (const id of piece.neighbors ?? []) {
        assert.equal(map[(piece.id*MAP_SIZE+id)*4], 255);
        assert.equal(map[(id*MAP_SIZE+piece.id)*4], 255);
      }
    }
    if (cut === 'classic') {
      const sign = puzzle.pieces[0].edges[1];
      assert.equal(at((1 + .10 * sign / 1.6) / 12, .5 / 12), sign === 1 ? 0 : 1);
      assert.equal(map[4],255); assert.equal(map[13*4],0);
    }
  }
});

test('one shared input upload preserves events, short taps, key edges, and off-board joins', () => {
  const writes = [];
  const bridge = new JigsawInput({ queue: { writeTexture: (dest, data) => writes.push([dest, data.slice()]) } }, {});
  const p = createPuzzle(1, 2, 2, false, 1042);
  bridge.attach(p);
  assert.deepEqual(writes[0][0].origin, [0, STATE_ROWS]);
  const state = () => new Float32Array(writes.at(-1)[1].buffer);
  bridge.sync(-1,-1,false); bridge.flush();
  assert.equal(state()[1], 0);
  bridge.sync(-1,-1,false); bridge.flush();
  assert.equal(writes.length, 2, 'stationary frame does not upload');
  for (const g of p.groups) Object.assign(g, { x: 40, y: 55 });
  snapGroup(p, p.groups[0], 2);
  assert.equal(puzzleProgress(p), 1);
  bridge.sync(p.groups[0].id, -1, false, undefined, true);
  bridge.event('drop',0); bridge.event('snap',0,1); bridge.event('complete',0);
  assert.equal(bridge.key('KeyM', true), false);
  bridge.key('Space',true); bridge.key('Space',false);
  bridge.pointer({x:.25,y:.125},true); bridge.pointer({x:.25,y:.125},false);
  bridge.flush();
  const a = state();
  assert.equal(a[1], 1); assert.equal(a[5], 1); assert.equal(a[2*MAP_SIZE], 0);
  assert.equal(a[MAP_SIZE], a[MAP_SIZE+1]); assert.equal(a[3*MAP_SIZE], 2);
  assert.deepEqual(Array.from(a.slice(8,12)), [.25,.875,1,1]);
  assert.equal(a[13*MAP_SIZE+32], 6); assert.equal(a[14],3);
  assert.deepEqual([0,1,2].map(i => a[14*MAP_SIZE+i*4]), [events.drop,events.snap,events.complete]);
  bridge.flush();
  assert.equal(state()[14],0); assert.equal(state()[10],0); assert.equal(state()[13*MAP_SIZE+32],4);
  for (let i=0;i<35;i++) bridge.event('rotate', i);
  bridge.flush();
  assert.deepEqual(Array.from(state().slice(14,17)), [32,3,3]);
  bridge.clearInput(); bridge.flush();
  assert.equal(state()[13*MAP_SIZE+32],0);
  const rect = {x:10,y:20,width:600,height:600};
  assert.equal(previewPoint({x:100,y:60}, rect, 2), undefined);
  assert.deepEqual(previewPoint({x:310,y:320}, rect, 2), {x:.5,y:.5});
  assert.equal(previewPoint({x:70,y:160}, rect, .5), undefined);
});

test('the built-in Jovian sphere imports and restores as a continuous 2:1 ShaderLab texture', () => {
  const source = readFileSync(new URL('../jigsaw-puzzle/assets/jovian-storm.hya', import.meta.url));
  const imported = runHyaImportTask(request('import', { bytes: Uint8Array.from(source).buffer }));
  assert.equal(imported.ok, true, imported.error);
  assert.equal(imported.result.kind, 'animation');
  const restored = runHyaImportTask(request('restore', { animation: imported.result.animation }));
  assert.equal(restored.ok, true, restored.error);
  for (const { result: { document } } of [imported, restored]) {
    assert.equal(document.continuousShader, true);
    assert.equal(document.canvas.width, document.canvas.height * 2);
    assert.ok(planHyaRendering(document).intermediateBytes <= HYA_INTERMEDIATE_BYTE_LIMIT);
  }
});
test('continuous ShaderLab graph retains the original bytes through import, restore and progress export', () => {
  const bytes = feedbackShaderFixture(), original = bytes.slice(0);
  const imported = runHyaImportTask(request('import', { bytes }));
  assert.equal(imported.ok, true, imported.error);
  const { document, animation } = imported.result;
  assert.equal(document.continuousShader, true);
  assert.deepEqual(bytes, original);
  assert.equal(document.backingBuffer, bytes);
  assert.deepEqual(Buffer.from(animation.dataUrl.split(',')[1], 'base64'), Buffer.from(original));
  // Two canvas allocations, four half-float buffers, one extra feedback surface.
  assert.equal(planHyaRendering(document).intermediateBytes, 640 * 320 * (8 + 5 * 8));
  const restored = runHyaImportTask(request('restore', { animation }));
  assert.equal(restored.result.document.continuousShader, true);
  const exported = runHyaImportTask(request('export', { saved: { ...saved(), animation } }));
  const reopened = runHyaImportTask(request('import', { bytes: exported.result.bytes }));
  assert.equal(reopened.ok, true, reopened.error);
  assert.equal(reopened.result.document.continuousShader, true);
  assert.deepEqual(reopened.result.document.nodes, document.nodes);
  assert.deepEqual(reopened.result.saved.animation, animation);
  const loop = decodePuzzleHya(new Uint8Array(feedbackShaderFixture(undefined, 0)));
  assert.equal(loop.document.continuousShader, undefined);
});
test('feedback clears before sampling a new cycle, including equal phases and skipped loops', () => {
  for (const continuous of [false, true]) {
    const frames = [], history = [{ green: 0 }, { green: 0 }];
    const owner = Object.create(PuzzleShaderPass.prototype);
    const stage = { outputs: history, times: [], inputs: [{}, {}], data: new Float32Array(68) };
    const encoder = {
      beginRenderPass({ colorAttachments: [{ view }] }) {
        view.green = 0;
        return { end() {}, setPipeline() {}, setBindGroup() {}, draw() {
          view.green = history[1 - history.indexOf(view)].green + 1;
          frames.push([stage.data[5], view.green]);
        } };
      },
      finish() {},
    };
    Object.assign(owner, { clock: new Float32Array(16), stages: [stage], frame: 0, lastTime: -1, lastCycle: 0,
      device: { createCommandEncoder: () => encoder, queue: { submit() {}, writeBuffer() {} } } });
    for (const ms of [0, 50, 370, 620, 620, 770, 1520]) {
      if (continuous) owner.apply(ms / 1000);
      else owner.apply(ms % 250 / 1000, ms, .25);
    }
    assert.deepEqual(frames, continuous ? [[0,1],[1,2],[2,3],[3,4],[4,5],[5,6]] : [[0,1],[1,2],[0,1],[0,1],[0,1],[0,1]]);
  }
});

test('worker rejects oversized bound textures and validates sources even for unused textures', () => {
  const big = 'data:image/png;base64,' + encodePng(5000, 32, Buffer.alloc(5000 * 32 * 4)).toString('base64');
  const run = (uri, bound) => runHyaImportTask(request('import', { bytes: feedbackShaderFixture((shader, doc) => {
    doc.resources.push({ id: 'extra', type: 'image', mimeType: 'image/png', uri });
    shader.textures.push({ id: 'optional', dimension: '2d', resources: ['extra'] });
    if (bound) shader.passes[0].channels[0] = { kind: 'texture', texture: 'optional' };
  }) }));
  assert.equal(run(big, false).ok, true);
  assert.match(run(big, true).error, /渲染预算/);
  assert.equal(run('https://example.invalid/image.png', false).ok, false);
  assert.equal(run('data:image/png;base64,AAAA', true).ok, false);
});

test('image admission charges each bound resource once including JPEG and WebP header variants', () => {
  const shader = { textures: ['a', 'alias', 'b'].map(id => ({ id, resources: [id === 'alias' ? 'a' : id] })),
    passes: [{ channels: ['a', 'alias', 'b'].map(texture => ({ kind: 'texture', texture })) }] };
  const header = (format, hex) => 'data:image/' + format + ';base64,' + Buffer.from(hex, 'hex').toString('base64');
  // Header-only fixtures describe 3x2 pixels. The second resource contributes a 1x1 PNG.
  for (const uri of [
    header('jpeg', 'ffd8ffe10005010203ffc200110800020003'),
    header('webp', '524946460000000057454250565038580a00000000000000020000010000'),
    header('webp', '5249464600000000574542505650384c050000002f02400000'),
    header('webp', '524946460000000057454250565038200a0000000000009d012a03000200'),
  ]) {
    const resources = [{ id: 'a', uri }, { ...resource, id: 'b' }];
    assert.doesNotThrow(() => checkShaderImages(shader, resources, 28));
    assert.throws(() => checkShaderImages(shader, resources, 27), /渲染预算/);
  }
});

test('multi-pass playback scales all buffers together without changing source or small shaders', () => {
  const bytes = feedbackShaderFixture((c,d) => {
    c.size = [2048,1024]; c.position = [1024,512]; d.canvas.width = 2048; d.canvas.height = 1024;
  });
  const { document } = decodePuzzleHya(new Uint8Array(bytes));
  const shader = document.nodes[0].components[0];
  const plan = planHyaRendering(document, shaderPlaybackLimit(shader, 4096));
  assert.deepEqual([plan.width, plan.height], [1280,640]);
  assert.equal(plan.intermediateBytes, 1280 * 640 * 48);
  assert.equal(shaderPlaybackLimit(shader, 1024), 1024);
  assert.equal(shaderPlaybackLimit({ ...shader, size: [640,320] }, 4096), 4096);
  assert.equal(shaderPlaybackLimit({ ...shader, passes: [shader.passes.at(-1)] }, 4096), 4096);
  assert.deepEqual(shader.size, [2048,1024]);
  assert.equal(planHyaRendering(document).width, 2048);
});
test('invalid ShaderLab graphs, unknown end tags and over-budget feedback are rejected', () => {
  for (const change of [
    c => c.passes.pop(), c => c.passes.reverse(), c => c.passes[0].id = 'bad',
    c => c.passes[0].channels[2].pass = 'image', c => c.textures[0].resources[0] = 'missing',
    c => c.passes[0].channels[0].texture = 'missing', c => c.textures[1].id = 'red',
    c => c.passes[0].dimensions[0] = 'cube', (c,d) => d.resources[1].uri = 'https://example.invalid/image.png',
  ]) assert.equal(runHyaImportTask(request('import', { bytes: feedbackShaderFixture(change) })).ok, false, String(change));
  assert.equal(runHyaImportTask(request('import', { bytes: feedbackShaderFixture(undefined, 4) })).ok, false);
  const large = feedbackShaderFixture((c, d) => {
    c.size = [2048, 2048]; c.position = [1024, 1024]; d.canvas.width = d.canvas.height = 2048;
    for (const pass of c.passes.slice(0, 4)) pass.channels[3] = { kind: 'buffer', pass: pass.id };
  });
  assert.match(runHyaImportTask(request('import', { bytes: large })).error, /渲染预算/);
});
test('ShaderLab admission rejects invalid ABI, bindings, placement, parameters and unrelated binaries', () => {
  for (const change of [
    c => c.abi = 'unknown', c => c.passes[0].channels[0] = { kind: 'buffer', pass: 'buffer-a' },
    c => c.size[0] = 4096, c => c.position[0] = 12, c => c.parameters[0].slot = 8,
    c => c.parameters[0].value = 999, c => c.parameters[0].initial = 'invalid', c => delete c.parameters[0].min,
    c => c.parameters[0].step = 0, c => c.presets = [null], c => c.presets = [{ name: 'bad', values: { 7: .1 } }],
    c => c.presets = [{ name: 'bad', values: { 0: -1 } }], c => c.presets = Array(2).fill({ name: 'a', values: {} }),
    c => c.passes[0].wgsl = '', (c, d) => d.resources[0].id = 'other',
  ]) {
    const response = runHyaImportTask(request('import', { bytes: shaderFixture(change) }));
    assert.equal(response.ok, false, String(change));
  }
});
test('ShaderLab accepts typed preset values and boundary values', () => {
  const bytes = shaderFixture(c => {
    c.parameters.push({ name: 'enabled', slot: 1, kind: 'bool', value: true, initial: false },
      { name: 'tint', slot: 7, kind: 'color', value: '#ff23a0', initial: '#000000' });
    c.presets = [{ name: 'night', values: { 0: 0, 1: false, 7: '#FACADE' } }, { name: 'day', values: { 0: 1 } }];
  });
  const result = runHyaImportTask(request('import', { bytes }));
  assert.equal(result.ok, true, result.error);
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
