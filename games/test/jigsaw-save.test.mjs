import test from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { MemorySaveBackend } from '@haiyue/engine/save';
import { SingleSlotGameSave } from '../save/SingleSlotGameSave.ts';

registerHooks({ resolve(specifier, context, next) {
  return next(/^\.{1,2}\//.test(specifier) && !/\.[a-z0-9]+$/i.test(specifier) ? `${specifier}.ts` : specifier, context);
} });
const { isJigsawPreferences } = await import('../jigsaw-puzzle/save/preferences.ts');
const { createPuzzle, snapGroup, rotateGroup } = await import('../jigsaw-puzzle/rules/model.ts');
const { captureJigsawSave, isJigsawSaveData, restoreJigsawPuzzle } = await import('../jigsaw-puzzle/save/saveState.ts');
const image = { width: 900, height: 600, dataUrl: 'data:image/png;base64,aGVsbG8=' };
const fixture = () => createPuzzle(2, 3, image.width / image.height, true, 1042);
const save = () => captureJigsawSave(fixture(), 1042, image);
const { encodeJigsawHya, decodeJigsawHya, JIGSAW_HYA_EXTENSION } = await import('../jigsaw-puzzle/save/hya.ts');
const { defaultWallpaper } = await import('../jigsaw-puzzle/media/settings.ts');
const { decodeAnimationBinary } = await import('@haiyue/animation-spec');
const { encodeAnimationBinary } = await import('@haiyue/animation-spec');
const { parseHyaWallpaper, saveHyaWallpaper, readHyaWallpaper } = await import('../jigsaw-puzzle/media/hyaSource.ts');
const { decodePuzzleHya } = await import('../jigsaw-puzzle/save/hya.ts');
const { JigsawSave } = await import('../jigsaw-puzzle/save/JigsawSave.ts');
const { readFileSync } = await import('node:fs');
const nativeDocument = () => JSON.parse(readFileSync(new URL('./fixtures/jigsaw/native-hya.json', import.meta.url), 'utf8'));

test('native visual HYA imports separately from puzzle saves and survives autosave/HYA export', () => {
  const bytes = new Uint8Array(encodeAnimationBinary(nativeDocument())), imported = decodePuzzleHya(bytes);
  assert.equal(imported.kind, 'animation');
  assert.equal(readHyaWallpaper(imported.animation).nodes.length, 3);
  const data = captureJigsawSave(fixture(), 1042, image, defaultWallpaper(), undefined, false, imported.animation);
  assert.ok(isJigsawSaveData(data));
  const exported = decodePuzzleHya(encodeJigsawHya(data)); assert.equal(exported.kind, 'puzzle');
  assert.deepEqual(exported.saved.animation, imported.animation);
  assert.deepEqual(restoreJigsawPuzzle(exported.saved), fixture());
});

test('native HYA rejects corrupt binaries, unsupported components, external resources and excessive particle counts', () => {
  assert.throws(() => parseHyaWallpaper(new Uint8Array([1, 2, 3])));
  for (const mutate of [
    d => { d.resources = [{ id: 'remote', type: 'image', uri: 'https://example.com/image.png' }]; },
    d => { d.nodes[2].components[0].maxParticles = 3000; },
    d => { d.nodes[1].components = [{ type: 'text2d', text: 'requires fonts', size: [100, 30], color: [1, 1, 1, 1] }]; },
  ]) { const document = nativeDocument(); mutate(document); assert.throws(() => parseHyaWallpaper(new Uint8Array(encodeAnimationBinary(document)))); }
  const data = save(); data.animation = { dataUrl: 'https://example.com/file.hya' }; assert.equal(isJigsawSaveData(data), false);
  data.animation = saveHyaWallpaper(new Uint8Array(encodeAnimationBinary(nativeDocument()))); data.video = { dataUrl: 'data:video/webm;base64,aGVsbG8=' }; assert.equal(isJigsawSaveData(data), false);
});

test('Wallpaper Engine container and texture codecs reject invalid ranges and decode exact literal/back-reference data', async () => {
  const { readPkg, readTex, decodeLz4, encodePng } = await import('../../scripts/wallpaper-engine/formats.mjs');
  assert.deepEqual([...decodeLz4(Buffer.from([0x32, 97, 98, 99, 3, 0]), 9)], [...Buffer.from('abcabcabc')]);
  for (const [bytes, size] of [[Buffer.from([0x0f]), 4], [Buffer.from([0, 0, 0]), 4], [Buffer.from([0x10, 1]), 2]]) assert.throws(() => decodeLz4(bytes, size));
  const uint = n => { const b = Buffer.alloc(4); b.writeUInt32LE(n); return b; };
  const str = value => Buffer.concat([uint(Buffer.byteLength(value)), Buffer.from(value)]);
  const pkg = name => Buffer.concat([str('PKGV0008'), uint(1), str(name), uint(0), uint(2), Buffer.from('ok')]);
  assert.equal(readPkg(pkg('scene.json')).files.get('scene.json').toString(), 'ok');
  assert.throws(() => readPkg(pkg('../scene.json'))); assert.throws(() => readPkg(pkg('scene.json').subarray(0, -1)));
  const tex = Buffer.concat([Buffer.from('TEXV0005\0TEXI0001\0'), ...[9, 0, 2, 1, 2, 1, 0].map(uint), Buffer.from('TEXB0003\0'), uint(1), uint(0xffffffff), uint(1), ...[2, 1, 0, 2, 2].map(uint), Buffer.from([0, 255])]);
  assert.deepEqual([...readTex(tex).rgba], [255, 255, 255, 0, 255, 255, 255, 255]); assert.throws(() => readTex(tex.subarray(0, -1)));
  const { inflateSync } = await import('node:zlib');
  const pixels = Buffer.from([255, 0, 0, 255, 0, 255, 0, 128]), png = encodePng(2, 1, pixels), chunks = [];
  for (let p = 8; p < png.length;) { const size = png.readUInt32BE(p); if (png.toString('ascii', p + 4, p + 8) === 'IDAT') chunks.push(png.subarray(p + 8, p + 8 + size)); p += size + 12; }
  assert.deepEqual(inflateSync(Buffer.concat(chunks)), Buffer.concat([Buffer.from([0]), pixels]));
});

test('Wallpaper conversion preserves source pixels, maps bloom and reports incomplete source effects', async () => {
  const { convertWallpaper } = await import('../../scripts/wallpaper-engine/convert.mjs');
  const { encodePng } = await import('../../scripts/wallpaper-engine/formats.mjs');
  const uint = n => { const b = Buffer.alloc(4); b.writeUInt32LE(n); return b; };
  const str = value => Buffer.concat([uint(Buffer.byteLength(value)), Buffer.from(value)]);
  const png = encodePng(2, 1, Buffer.from([255, 0, 0, 255, 0, 255, 0, 255]));
  const tex = Buffer.concat([Buffer.from('TEXV0005\0TEXI0001\0'), ...[0, 0, 2, 1, 2, 1, 0].map(uint), Buffer.from('TEXB0003\0'), uint(1), uint(13), uint(1), ...[2, 1, 0, 0, png.length].map(uint), png]);
  const files = Object.entries({
    'scene.json': JSON.stringify({ general: { orthogonalprojection: { width: 2, height: 1 }, bloom: true }, objects: [
      { id: 1, image: 'models/main.json', origin: '1 0.5 0', size: '2 1', effects: [{ file: 'effects/waterripple/effect.json' }] },
      { id: 2, sound: ['sounds/music.mp3'] },
    ] }),
    'models/main.json': JSON.stringify({ material: 'materials/main.json' }),
    'materials/main.json': JSON.stringify({ passes: [{ textures: ['main'] }] }),
    'materials/main.tex': tex,
  }).map(([name, data]) => [name, Buffer.from(data)]);
  let offset = 0; const entries = files.map(([name, data]) => { const entry = Buffer.concat([str(name), uint(offset), uint(data.length)]); offset += data.length; return entry; });
  const pkg = Buffer.concat([str('PKGV0008'), uint(files.length), ...entries, ...files.map(([, data]) => data)]);
  const result = convertWallpaper(pkg, { title: 'Synthetic scene', file: 'scene.json', type: 'scene' }, () => { throw new Error('No external assets'); });
  assert.deepEqual(result.document.nodes[0].transform.position, [1, .5]);
  assert.deepEqual(Buffer.from(result.document.resources[0].uri.split(',')[1], 'base64'), png);
  assert.ok(result.report.omitted.some(entry => entry.feature.includes('waterripple')));
  assert.ok(result.report.omitted.some(entry => entry.feature === 'background music'));
  assert.equal(result.report.omitted.some(entry => entry.feature === 'bloom'), false);
  assert.equal(result.document.extensions['org.haiyue.image-effects@1'].composition[0].kind, 'bloom');
  assert.equal(parseHyaWallpaper(result.bytes).nodes.length, 1);
});

test('MPEG music duration follows actual frames so long tracks are not restarted every minute', async () => {
  const { readMp3Duration } = await import('../../scripts/wallpaper-engine/formats.mjs');
  const frame = Buffer.alloc(417); frame.writeUInt32BE(0xfffb9000);
  const bytes = Buffer.concat([Buffer.from('ID3\x04\0\0\0\0\0\0'), ...Array.from({ length: 3000 }, () => frame)]);
  assert.ok(Math.abs(readMp3Duration(bytes) - 3000 * 1152 / 44100) < .000001);
  assert.throws(() => readMp3Duration(Buffer.from('invalid')));
});

test('native HYA accepts explicitly supported image effects, particle dynamics and embedded stream audio', () => {
  const source = nativeDocument(), image = 'org.haiyue.image-effects@1', particles = 'org.haiyue.particle-dynamics@1';
  source.extensionsUsed = [image, particles]; source.extensionsRequired = [image, particles];
  source.extensions = { [image]: { version: 1, content: [{ kind: 'local-contrast', strength: .38, radius: 6 }], composition: [{ kind: 'bloom', strength: 1.23, threshold: .51, radius: 6 }] } };
  source.nodes[2].components[0].dynamics = { version: 1, flipbook: { columns: 2, rows: 2, frames: 4, fps: 4, mode: 'loop' } };
  source.resources ??= []; source.resources.push({ id: 'music', type: 'audio', uri: 'data:audio/mpeg;base64,AA==', mimeType: 'audio/mpeg' });
  source.nodes.push({ id: 'music', components: [{ type: 'audio', resource: 'music', loop: true, playbackProfile: 'stream' }] });
  const bytes = new Uint8Array(encodeAnimationBinary(source)), imported = saveHyaWallpaper(bytes);
  assert.equal(readHyaWallpaper(imported).nodes.at(-1).components[0].playbackProfile, 'stream');
  const saved = captureJigsawSave(fixture(), 1042, { width: 900, height: 600, dataUrl: 'data:image/png;base64,aGVsbG8=' }, defaultWallpaper(), undefined, false, imported);
  assert.deepEqual(decodePuzzleHya(encodeJigsawHya(saved)).saved.animation, imported);
  source.resources.at(-1).uri = 'https://example.com/music.mp3';
  assert.throws(() => parseHyaWallpaper(new Uint8Array(encodeAnimationBinary(source))), /内嵌/);
});

test('HYA v3 preserves dynamic media, glass cuts, settings and joined rotated progress', () => {
  const puzzle = createPuzzle(4, 5, 1.5, true, 1042, 'glass');
  puzzle.groups.forEach(g=>Object.assign(g,{x:50,y:60,angle:0})); snapGroup(puzzle,puzzle.groups[0],1); rotateGroup(puzzle,puzzle.groups[0],1);
  const settings = { ...defaultWallpaper(), effect:'aurora', parallax:true, particles:true, intensity:1, speed:2 };
  const data = captureJigsawSave(puzzle,1042,image,settings,{dataUrl:'data:video/webm;base64,aGVsbG8='});
  assert.ok(isJigsawSaveData(data));
  const bytes = encodeJigsawHya(data);
  assert.equal(new DataView(bytes.buffer,bytes.byteOffset).getUint32(4,true),3,'uses the installed 0.3.0 v3 encoder');
  assert.deepEqual(decodeJigsawHya(bytes),data);
  assert.deepEqual(restoreJigsawPuzzle(decodeJigsawHya(bytes)),puzzle);
  assert.throws(()=>decodeAnimationBinary(bytes.slice().buffer), 'generic players must negotiate the required wallpaper extension');
  const old=bytes.slice(); new DataView(old.buffer).setUint32(4,2,true); assert.throws(()=>decodeJigsawHya(old));
  const corrupt=bytes.slice(0,40); assert.throws(()=>decodeJigsawHya(corrupt));
  assert.ok(JIGSAW_HYA_EXTENSION.endsWith('@1'));
});

test('legacy static saves still restore and malformed media or effect settings are rejected', () => {
  const old=save(); delete old.cutStyle; assert.ok(isJigsawSaveData(old)); assert.equal(restoreJigsawPuzzle(old).cutStyle,'classic');
  for (const mutate of [d=>{d.cutStyle='bad';},d=>{d.wallpaper={...defaultWallpaper(),speed:Infinity};},d=>{d.wallpaper={...defaultWallpaper(),effect:'arbitrary-code'};},d=>{d.video={dataUrl:'https://example.com/movie.webm'};}]) {
    const data=save();mutate(data);assert.equal(isJigsawSaveData(data),false);assert.throws(()=>encodeJigsawHya(data));
  }
});

test('glass saves carry their cut algorithm and old unversioned Voronoi saves retain their exact silhouette', () => {
  const old=createPuzzle(4,5,1.5,true,1042,'glass','voronoi');
  const legacy=captureJigsawSave(old,1042,image);delete legacy.glassPattern;
  assert.ok(isJigsawSaveData(legacy));assert.deepEqual(restoreJigsawPuzzle(legacy),old);
  const current=createPuzzle(4,5,1.5,true,1042,'glass'),data=captureJigsawSave(current,1042,image);
  assert.equal(data.glassPattern,'impact-v3');assert.deepEqual(restoreJigsawPuzzle(decodeJigsawHya(encodeJigsawHya(data))),current);
  const radial=createPuzzle(4,5,1.5,true,1042,'glass','impact');assert.deepEqual(restoreJigsawPuzzle(captureJigsawSave(radial,1042,image)),radial,'old radial cuts retain their exact outlines');
  const refined=createPuzzle(4,5,1.5,true,1042,'glass','impact-v2');assert.deepEqual(restoreJigsawPuzzle(captureJigsawSave(refined,1042,image)),refined,'old refined cuts retain their exact outlines');
  data.glassPattern='unknown';assert.equal(isJigsawSaveData(data),false);
});

test('HYA and autosave preserve a fused pane after it moves outside the target', () => {
  const p=createPuzzle(4,5,1.5,false,1042,'glass');p.groups.forEach(g=>Object.assign(g,{x:0,y:0}));snapGroup(p,p.groups[0],1);p.groups[0].x=70;
  const data=captureJigsawSave(p,1042,image,defaultWallpaper(),undefined,true);
  assert.ok(isJigsawSaveData(data));assert.equal(data.glassFused,true);assert.deepEqual(decodeJigsawHya(encodeJigsawHya(data)),data);
  for(const modify of [d=>{d.glassFused='yes';},d=>{d.cutStyle='classic';delete d.glassPattern;},d=>{d.groups=save().groups;}]){
    const invalid=structuredClone(data);modify(invalid);assert.equal(isJigsawSaveData(invalid),false);
  }
});

test('Engine preferences restore language and skin independently of the saved puzzle', async () => {
  const backend = new MemorySaveBackend();
  const options = { gameId: 'jigsaw-puzzle', name: '星拼图设置', backend, validateData: isJigsawPreferences };
  const original = { rows: 4, cols: 5, allowRotation: false };
  await new SingleSlotGameSave(options).saveNow(original);
  assert.deepEqual(await new SingleSlotGameSave(options).load(), original);
  const next = { ...original, language: 'ja-JP', skin: 'cosmos' };
  await new SingleSlotGameSave(options).saveNow(next);
  assert.deepEqual(await new SingleSlotGameSave(options).load(), next);
});

test('save restores identical seeded cuts, joined groups, position, rotation, stacking and moves', () => {
  const p = fixture();
  p.groups.forEach((g, i) => Object.assign(g, { x: 1000 + i * 1000, y: 300, angle: 0 }));
  const a = p.groups.find(g => g.pieces.includes(0)), b = p.groups.find(g => g.pieces.includes(1));
  Object.assign(a, { x: b.x, y: b.y });
  assert.equal(snapGroup(p, a, 10), 1);
  rotateGroup(p, a, 1); a.x += 47; a.order = 100;
  const data = captureJigsawSave(p, 1042, image);
  assert.ok(isJigsawSaveData(data));
  const restored = restoreJigsawPuzzle(data);
  assert.deepEqual(restored, p);
  a.x += 123; a.pieces.reverse();
  assert.notDeepEqual(data.groups, p.groups, 'queued writes must hold committed snapshots');
  restored.groups[0].y += 10;
  assert.notDeepEqual(restored.groups, data.groups, 'restored state must not mutate stored data');
});

test('save supports single pieces, completed puzzles, portrait uploads and 144 pieces', () => {
  for (const [rows, cols, width, height] of [[1, 1, 900, 600], [12, 12, 500, 900], [1, 12, 1400, 1]]) {
    const p = createPuzzle(rows, cols, width / height, false, 0xffffffff);
    p.groups.forEach(g => Object.assign(g, { x: 0, y: 0 }));
    snapGroup(p, p.groups[0], 1);
    const data = captureJigsawSave(p, 0xffffffff, { ...image, width, height });
    assert.ok(isJigsawSaveData(data));
    assert.deepEqual(restoreJigsawPuzzle(data), p);
    assert.equal(restoreJigsawPuzzle(data).groups.length, 1);
  }
});

test('save validation rejects corrupt settings, images, transforms and partitions', () => {
  for (const mutate of [
    d => { d.rows = 0; }, d => { d.cols = 13; }, d => { d.seed = -1; }, d => { d.seed = 2 ** 32; },
    d => { d.moves = NaN; }, d => { d.image = null; }, d => { d.image.width = 0; },
    d => { d.image.height = 1401; }, d => { d.image.dataUrl = 'https://example.com/image.png'; },
    d => { d.image.dataUrl = 'data:image/png;base64,'; }, d => { d.groups = []; },
    d => { d.groups.pop(); }, d => { d.groups[0].x = Infinity; }, d => { d.groups[0].y = NaN; },
    d => { d.groups[0].angle = 4; }, d => { d.groups[0].angle = .5; },
    d => { d.allowRotation = false; d.groups[0].angle = 1; },
    d => { d.groups[0].id = 42; }, d => { d.groups[0].order = d.groups[1].order; },
    d => { d.groups[0].pieces.push(d.groups[1].pieces[0]); },
    d => { d.groups[0].pieces.push(d.groups[0].pieces[0]); },
    d => { d.groups[0].pieces[0] = -1; },
    d => { // Row wrapping is not adjacency: 2 and 3 are disconnected in a 2x3 puzzle.
      d.groups = d.groups.filter(g => ![2, 3].includes(g.id));
      d.groups.push({ id: 2, pieces: [2, 3], angle: 0, x: 0, y: 0, order: 100 });
    },
  ]) {
    const data = save(); mutate(data); assert.equal(isJigsawSaveData(data), false, mutate.toString());
  }
  for (const data of [null, {}, { rows: 2, cols: 3, allowRotation: false }]) assert.equal(isJigsawSaveData(data), false);
});

test('spherical tilings form closed manifolds with 12 pentagons and shared curved boundaries', async () => {
  const { sphereFaces, dot } = await import('../jigsaw-puzzle/rules/sphere.ts');
  for (const count of [32,42,92]) {
    const cells = sphereFaces(count), vertices = new Set(), edges = new Map();
    assert.equal(cells.length,count);
    assert.equal(cells.filter(c => c.corners.length===5).length,12);
    assert.equal(cells.filter(c => c.corners.length===6).length,count-12);
    for (const [id,cell] of cells.entries()) {
      assert.equal(cell.neighbors.length,cell.corners.length);
      for (const other of cell.neighbors) {
        assert.ok(cells[other].neighbors.includes(id));
        assert.equal(cell.corners.filter(point => cells[other].corners.includes(point)).length,2);
      }
      for (const [i,a] of cell.corners.entries()) {
        assert.ok(Math.abs(dot(a,a)-1)<1e-10 && dot(a,cell.normal)>.8);
        vertices.add(a);
        const key = [a,cell.corners[(i+1)%cell.corners.length]].map(p=>JSON.stringify(p)).sort().join('/');
        edges.set(key,(edges.get(key)??0)+1);
      }
    }
    assert.ok([...edges.values()].every(n=>n===2));
    assert.equal(cells.length-edges.size+vertices.size,2);
  }
});

test('globe rejects hidden or wrong targets, restores camera and tray, and completes exactly once', async () => {
  const { defaultSphere, targetPosition, placeSpherePiece, arrangeSphere } = await import('../jigsaw-puzzle/rules/sphere.ts');
  const { isPuzzleComplete, placedPieces } = await import('../jigsaw-puzzle/rules/model.ts');
  for (const count of [32,42,92]) {
    const p = createPuzzle(4,5,1.5,false,1042,'sphere',undefined,{ ...defaultSphere(),count,guided:false });
    const face = p.pieces.find(piece=>targetPosition(piece.face,p.sphere).z<0);
    assert.equal(placeSpherePiece(p,p.groups[face.id],targetPosition(face.face,p.sphere)),false);
    for (const [i,piece] of p.pieces.entries()) {
      const n=piece.face.normal;
      p.sphere.yaw=-Math.atan2(n.x,n.z);p.sphere.pitch=Math.asin(n.y);
      const target=targetPosition(piece.face,p.sphere);
      assert.ok(target.z>.999);
      assert.equal(placeSpherePiece(p,p.groups[i],{x:700,y:700}),false);
      assert.equal(placeSpherePiece(p,p.groups[i],target),true);
      assert.equal(placeSpherePiece(p,p.groups[i],target),false);
      assert.equal(isPuzzleComplete(p),i===count-1);
      if (i===7) {
        arrangeSphere(p);
        const data=captureJigsawSave(p,1042,image);
        assert.deepEqual(restoreJigsawPuzzle(decodeJigsawHya(encodeJigsawHya(data))),p);
        const owner=new JigsawSave({backend:new MemorySaveBackend()});await owner.saveNow(data);
        assert.deepEqual(await owner.load(),data);
        for(const sphere of [null,{...data.sphere,count:12},{...data.sphere,pitch:2},{...data.sphere,yaw:Infinity},{...data.sphere,guided:0}])
          assert.equal(isJigsawSaveData({...data,sphere}),false);
        assert.equal(isJigsawSaveData({...data,cutStyle:'classic'}),false);
        assert.equal(isJigsawSaveData({...data,allowRotation:true}),false);
        const outside = structuredClone(data); outside.groups[8].x = 5000;
        assert.equal(isJigsawSaveData(outside),false);
        const overlap = structuredClone(data);
        Object.assign(overlap.groups[8], {x:data.groups[9].x,y:data.groups[9].y});
        assert.equal(isJigsawSaveData(overlap),false);
      }
    }
    assert.equal(p.moves,count);assert.equal(placedPieces(p),count);
  }
});

test('engine autosave persists the latest independent snapshot and replaces the previous game', async () => {
  const backend = new MemorySaveBackend();
  const options = { gameId: 'jigsaw-puzzle', name: '拼图测试', backend, validateData: isJigsawSaveData };
  const saves = new SingleSlotGameSave(options);
  const first = save(); saves.save(first);
  const next = save(); next.groups[0].x += 50; next.moves = 8; saves.save(next);
  await saves.flush();
  assert.deepEqual(await new SingleSlotGameSave(options).load(), next);
  const replacement = captureJigsawSave(createPuzzle(1, 1, .5, false, 9), 9, { ...image, width: 450, height: 900 });
  await saves.saveNow(replacement);
  assert.deepEqual(await new SingleSlotGameSave(options).load(), replacement);
  assert.equal((await backend.list('jigsaw-puzzle')).length, 1);
});

test('engine rejects an invalid saved partition and retains it until an explicit reset', async () => {
  const backend = new MemorySaveBackend();
  const options = { gameId: 'jigsaw-puzzle', name: '拼图测试', backend, validateData: isJigsawSaveData };
  const bad = save(); bad.groups.pop();
  await new SingleSlotGameSave({ ...options, validateData: () => true }).saveNow(bad);
  const saves = new SingleSlotGameSave(options);
  await assert.rejects(saves.load());
  assert.equal((await backend.list('jigsaw-puzzle')).length, 1);
  await assert.rejects(saves.saveNow(save()), 'a fallback board must not overwrite the unread partition');
  await saves.clear();
  assert.equal((await backend.list('jigsaw-puzzle')).length, 0);
});

test('jigsaw moves store small Engine progress references and never rewrite immutable media', async () => {
  const backend = new MemorySaveBackend(), owner = new JigsawSave({ backend });
  const data = save(); data.animation = { dataUrl: 'data:application/vnd.haiyue.animation;base64,' + 'AAAA'.repeat(32768) };
  await owner.saveNow(data);
  const before = await backend.list('jigsaw-puzzle-media');
  for (let i = 0; i < 3; i++) { const next = structuredClone(data); next.moves = i + 1; await owner.saveNow(next); }
  assert.deepEqual(owner.snapshot(), { mediaWrites: 1, progressWrites: 4 });
  const stored = await backend.read('jigsaw-puzzle', 'autosave');
  assert.equal(stored.data.storage, 'jigsaw-progress@2'); assert.equal(stored.data.animation, undefined); assert.equal(stored.data.image.dataUrl, undefined);
  assert.ok(JSON.stringify(stored).length < 10000);
  assert.deepEqual(await backend.list('jigsaw-puzzle-media'), before);
  const restored = await new JigsawSave({ backend }).load(); assert.equal(restored.moves, 3); assert.deepEqual(restored.animation, data.animation);
});

test('legacy full saves migrate and failed media replacement preserves the committed puzzle', async () => {
  class FailingBackend extends MemorySaveBackend { fail = false; async write(envelope) { if (this.fail && envelope.gameId === 'jigsaw-puzzle') throw new Error('write failed'); return super.write(envelope); } }
  const backend = new FailingBackend(), data = save();
  await new SingleSlotGameSave({ gameId: 'jigsaw-puzzle', name: 'legacy', backend, validateData: isJigsawSaveData }).saveNow(data);
  const owner = new JigsawSave({ backend }); assert.deepEqual(await owner.load(), data); await owner.saveNow(data);
  backend.fail = true; const next = save(); next.image.dataUrl += 'AAAA';
  await assert.rejects(owner.saveNow(next), /write failed/); backend.fail = false;
  assert.deepEqual(await new JigsawSave({ backend }).load(), data); assert.equal((await backend.list('jigsaw-puzzle-media')).length, 1);
});

test('outdated tabs cannot overwrite, replace or clear a newer puzzle', async () => {
  for (const action of ['unchanged', 'move', 'replace', 'clear']) {
    const backend = new MemorySaveBackend(), current = new JigsawSave({ backend });
    await current.saveNow(save());
    const stale = new JigsawSave({ backend }), old = await stale.load();
    const next = save(); next.image.dataUrl += 'AAAA'; next.moves = 4;
    await current.saveNow(next);
    if (action === 'move') old.moves++;
    if (action === 'replace') old.image.dataUrl += 'BBBB';
    await assert.rejects(action === 'clear' ? stale.clear() : stale.saveNow(old), /其他页面/);
    assert.deepEqual(await new JigsawSave({ backend }).load(), next);
    assert.equal((await backend.list('jigsaw-puzzle-media')).length, 1);
    assert.deepEqual(await stale.load(), next);
    await stale.saveNow({ ...next, moves: 5 });
  }
});

test('simultaneous same-image writes commit only one observed revision', async () => {
  const backend = new MemorySaveBackend(), a = new JigsawSave({ backend }), b = new JigsawSave({ backend });
  await a.saveNow(save());
  const data = await b.load();
  const results = await Promise.allSettled([a.saveNow({ ...data, moves: 1 }), b.saveNow({ ...data, moves: 2 })]);
  assert.equal(results.filter(r => r.status === 'fulfilled').length, 1);
  const winner = results.findIndex(r => r.status === 'fulfilled');
  assert.equal((await new JigsawSave({ backend }).load()).moves, winner + 1);
  await [a,b][winner].clear();
  await assert.rejects([a,b][1-winner].saveNow(data));
  assert.equal(await new JigsawSave({ backend }).load(), null);
});

test('glass connectivity follows the exact seed, aspect and cut version across cached writes', () => {
  for (const pattern of ['impact-v3', 'voronoi', 'impact', 'impact-v2', 'impact-v3']) {
    for (const seed of [12, 19]) for (const width of [900, 400]) {
      const puzzle = createPuzzle(4, 5, width / image.height, true, seed, 'glass', pattern);
      for (const piece of puzzle.pieces.slice(1)) {
        const data = captureJigsawSave(puzzle, seed, { ...image, width });
        data.groups.find(group => group.id === 0).pieces.push(piece.id);
        data.groups = data.groups.filter(group => group.id !== piece.id);
        assert.equal(isJigsawSaveData(data), puzzle.pieces[0].neighbors.includes(piece.id));
      }
    }
  }
});

test('missing media blocks autosave and preserves its progress reference until explicit reset', async () => {
  const backend = new MemorySaveBackend(), owner = new JigsawSave({ backend }); await owner.saveNow(save());
  const before = await backend.read('jigsaw-puzzle', 'autosave'); await backend.delete('jigsaw-puzzle-media', before.data.mediaId);
  const broken = new JigsawSave({ backend }); await assert.rejects(broken.load(), /素材存档/); await assert.rejects(broken.saveNow(save()));
  assert.deepEqual(await backend.read('jigsaw-puzzle', 'autosave'), before); await broken.clear(); await broken.saveNow(save()); assert.ok(await broken.load());
});
