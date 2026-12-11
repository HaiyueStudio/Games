import test from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { MemorySaveBackend } from '@haiyue/engine/save';
import { SingleSlotGameSave } from '../save/SingleSlotGameSave.ts';

registerHooks({ resolve(specifier, context, next) {
  return next(/^\.{1,2}\//.test(specifier) && !/\.[a-z0-9]+$/i.test(specifier) ? `${specifier}.ts` : specifier, context);
} });
const { createPuzzle, snapGroup, rotateGroup } = await import('../jigsaw-puzzle/rules/model.ts');
const { captureJigsawSave, isJigsawSaveData, restoreJigsawPuzzle } = await import('../jigsaw-puzzle/save/saveState.ts');
const image = { width: 900, height: 600, dataUrl: 'data:image/png;base64,aGVsbG8=' };
const fixture = () => createPuzzle(2, 3, image.width / image.height, true, 1042);
const save = () => captureJigsawSave(fixture(), 1042, image);
const { encodeJigsawHya, decodeJigsawHya, JIGSAW_HYA_EXTENSION } = await import('../jigsaw-puzzle/save/hya.ts');
const { defaultWallpaper } = await import('../jigsaw-puzzle/media/settings.ts');
const { decodeAnimationBinary } = await import('@haiyue/animation-spec');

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
