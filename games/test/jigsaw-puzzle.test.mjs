import test from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
registerHooks({ resolve(specifier, context, next) { return next(/^\.{1,2}\//.test(specifier) && !/\.[a-z0-9]+$/i.test(specifier) ? `${specifier}.ts` : specifier, context); } });
const { isJigsawPreferences } = await import('../jigsaw-puzzle/save/preferences.ts');
const { arrangeGroups, areNeighbors, createPuzzle, isGroupPlaced, isPuzzleComplete, placedPieces, pieceBounds, pieceCenter, groupCenter, puzzleBounds, rotateGroup, snapGroup, rotate } = await import('../jigsaw-puzzle/rules/model.ts');
import { pieceOutline } from '../jigsaw-puzzle/rules/outline.ts';
import { LANGUAGES, messages, text } from '../jigsaw-puzzle/ui/i18n.ts';

const puzzle = (rotation = true) => createPuzzle(3, 4, 1.5, rotation, 1042);
const group = (p, id) => p.groups.find(g => g.pieces.includes(id));
const near = (a, b) => { assert.ok(Math.abs(a.x - b.x) < 1e-8); assert.ok(Math.abs(a.y - b.y) < 1e-8); };
const { GlassFusion, GLASS_FUSION_SECONDS } = await import('../jigsaw-puzzle/rendering/GlassFusion.ts');

test('glass cells tile the image exactly with unequal areas and reciprocal shared edges', () => {
  for (const [rows, cols, aspect] of [[4, 5, 1.5], [12, 12, .75], [1, 12, .1], [12, 1, 10], [1, 1, 1]]) {
    const p = createPuzzle(rows, cols, aspect, true, 1042, 'glass');
    assert.deepEqual(p, createPuzzle(rows, cols, aspect, true, 1042, 'glass'));
    const areas = p.pieces.map(piece => {
      const polygon = piece.polygon;
      assert.ok(polygon.length >= 3);
      for (const v of polygon) assert.ok(v.x >= -p.width / 2 - 1e-6 && v.x <= p.width / 2 + 1e-6 && v.y >= -p.height / 2 - 1e-6 && v.y <= p.height / 2 + 1e-6);
      for (const other of piece.neighbors) assert.ok(areNeighbors(p, other, piece.id));
      return Math.abs(polygon.reduce((sum, v, i) => { const next = polygon[(i + 1) % polygon.length]; return sum + v.x * next.y - next.x * v.y; }, 0) / 2);
    });
    assert.ok(areas.every(area => area > 0));
    assert.ok(Math.abs(areas.reduce((a, b) => a + b) - p.width * p.height) < p.width * p.height * 1e-8);
    if (p.pieces.length > 1) assert.ok(Math.max(...areas) / Math.min(...areas) > 1.1);
    p.groups.forEach(g => Object.assign(g, { x: 50, y: 100, angle: 0 }));
    assert.equal(snapGroup(p, p.groups[0], 1), p.pieces.length - 1, 'actual shared-edge adjacency connects the entire tiling');
    rotateGroup(p, p.groups[0], 1); arrangeGroups(p, .6);
    const arranged = structuredClone(p); arrangeGroups(p, .6); assert.deepEqual(p, arranged);
  }
});

test('impact cracks radiate from one seeded strike with staggered cross cracks and exact piece counts', () => {
  for (const [rows, cols] of [[1, 1], [1, 2], [1, 7], [4, 5], [7, 7], [8, 9], [12, 12]]) {
    const p = createPuzzle(rows, cols, 1.5, false, 1042, 'glass');
    assert.equal(p.glassPattern, 'impact-v3'); assert.equal(p.pieces.length, rows * cols);
    assert.ok(Math.abs(p.impact.x) < p.width * .12 && Math.abs(p.impact.y) < p.height * .12);
    const centerPieces = p.pieces.filter(piece => piece.polygon.some(v => Math.hypot(v.x - p.impact.x, v.y - p.impact.y) < 1e-7));
    if (p.pieces.length > 1) assert.ok(centerPieces.length >= Math.min(3, p.pieces.length));
    if (p.pieces.length >= 20) assert.ok(centerPieces.length < p.pieces.length, 'cross cracks subdivide the outer parts of the continuous radial fan');
    const b = piece => pieceBounds(p, piece);
    assert.ok(p.groups.every(g => { const bounds=b(p.pieces[g.id]);return bounds.maxX+g.x < -p.width/2 || bounds.minX+g.x > p.width/2; }), 'unplaced glass starts outside the target window');
  }
});

test('primary fractures remain continuous strike-to-rim rays after perimeter subdivision', () => {
  const p=createPuzzle(4,5,1.5,false,1042,'glass'),rays=new Map();let radialLength=0,crossLength=0;
  for(const piece of p.pieces)for(let i=0;i<piece.polygon.length;i++){
    const a=piece.polygon[i],b=piece.polygon[(i+1)%piece.polygon.length],length=Math.hypot(b.x-a.x,b.y-a.y);if(length<1e-8)continue;
    if((Math.abs(Math.abs(a.x)-p.width/2)<1e-6&&Math.abs(a.x-b.x)<1e-6)||(Math.abs(Math.abs(a.y)-p.height/2)<1e-6&&Math.abs(a.y-b.y)<1e-6))continue;
    if(Math.abs((p.impact.x-a.x)*(b.y-a.y)-(p.impact.y-a.y)*(b.x-a.x))/length<1e-6){
      radialLength+=length;const da=Math.hypot(a.x-p.impact.x,a.y-p.impact.y),db=Math.hypot(b.x-p.impact.x,b.y-p.impact.y),far=da>db?a:b;
      const key=Math.atan2(far.y-p.impact.y,far.x-p.impact.x).toFixed(5),intervals=rays.get(key)??[];intervals.push([Math.min(da,db),Math.max(da,db)]);rays.set(key,intervals);
    }else crossLength+=length;
  }
  assert.equal(rays.size,12,'the default puzzle has twelve clear radial main cracks');
  assert.ok(radialLength/(radialLength+crossLength)>.7,'radial fractures dominate the internal outline');
  for(const intervals of rays.values()){
    intervals.sort((a,b)=>a[0]-b[0]);assert.ok(intervals[0][0]<1e-6);let reach=0;
    for(const [start,end]of intervals){assert.ok(start<=reach+1e-6,'a main crack must not break at a cross cut');reach=Math.max(reach,end);}
    assert.ok(reach>100,'each main crack reaches the outer part of the pane');
  }
});

test('refined impact cuts subdivide the oversized perimeter without changing the requested count or coverage', () => {
  const area=polygon=>Math.abs(polygon.reduce((sum,p,i)=>{const q=polygon[(i+1)%polygon.length];return sum+p.x*q.y-q.x*p.y;},0))/2;
  const old=createPuzzle(4,5,1.5,false,1042,'glass','impact'),current=createPuzzle(4,5,1.5,false,1042,'glass');
  assert.equal(current.pieces.length,20);near(current.impact,old.impact);
  assert.ok(Math.max(...current.pieces.map(p=>area(p.polygon)))<Math.max(...old.pieces.map(p=>area(p.polygon)))*.7);
  for(const seed of [0,1,1042,0xffffffff])for(const [rows,cols,aspect] of [[4,5,1.5],[12,12,.75],[12,12,1400],[12,12,1/1400]]){
    const p=createPuzzle(rows,cols,aspect,false,seed,'glass');
    assert.equal(p.pieces.length,rows*cols);assert.ok(p.pieces.every(piece=>area(piece.polygon)>0));
    assert.ok(Math.abs(p.pieces.reduce((sum,p)=>sum+area(p.polygon),0)-p.width*p.height)<p.width*p.height*1e-8);
    p.groups.forEach(g=>Object.assign(g,{x:0,y:0}));assert.equal(snapGroup(p,p.groups[0],1),rows*cols-1);
  }
});

test('glass fusion plays once on the game clock, pauses, and remains a whole pane when moved', () => {
  const fusion=new GlassFusion();fusion.reset(false);fusion.update(false,20,.05,true);assert.equal(fusion.phase,'fragmented');
  for(let i=0;i<18;i++)fusion.update(true,1,1/60,true);
  assert.equal(fusion.phase,'fusing');assert.equal(fusion.starts,1);assert.ok(fusion.progress>.1&&fusion.progress<1);
  const paused=fusion.snapshot();for(let i=0;i<60;i++)fusion.update(true,1,1/60,false);assert.deepEqual(fusion.snapshot(),paused);
  for(let i=0;i<GLASS_FUSION_SECONDS*60;i++)fusion.update(true,1,1/60,true);
  assert.equal(fusion.phase,'whole');assert.equal(fusion.progress,1);assert.equal(fusion.starts,1);
  fusion.update(false,1,.05,true);assert.equal(fusion.phase,'whole','moving the completed rigid pane cannot resurrect internal cracks');
  fusion.reset(false);assert.deepEqual(fusion.snapshot(),{phase:'fragmented',progress:0,starts:0});
  fusion.update(true,1,.05,true);fusion.update(false,2,.05,true);assert.equal(fusion.phase,'fragmented');assert.equal(fusion.progress,0);
  fusion.reset(true);for(let i=0;i<60;i++)fusion.update(true,1,1/60,true);assert.deepEqual(fusion.snapshot(),{phase:'whole',progress:1,starts:0},'restored complete games show a continuous pane without replaying the effect');
});

test('glass completion requires the assembled pane to return to the target with correct orientation', () => {
  const p=createPuzzle(4,5,1.5,true,1042,'glass');p.groups.forEach(g=>Object.assign(g,{x:50,y:60,angle:0}));
  snapGroup(p,p.groups[0],1);assert.equal(p.groups.length,1);assert.equal(isPuzzleComplete(p),false);assert.equal(placedPieces(p),0);
  const g=p.groups[0];Object.assign(g,{x:0,y:0,angle:1});assert.equal(isPuzzleComplete(p),false);
  g.angle=0;assert.equal(isPuzzleComplete(p),true);assert.equal(placedPieces(p),20);
  const complete=structuredClone(p);arrangeGroups(p);assert.deepEqual(p,complete,'tidying cannot remove already placed glass');
  g.x=8;snapGroup(p,g,10);assert.ok(isGroupPlaced(g));assert.ok(isPuzzleComplete(p));
  g.x=50;assert.equal(isPuzzleComplete(p),false,'moving the pane back out hides the revealed picture and clears completion');
});

test('glass packing uses each polygon bounds and cannot overlap rotated fragments', () => {
  const p = createPuzzle(8, 9, 1.5, true, 991, 'glass');
  const boxes = p.groups.map(g => {
    const b = pieceBounds(p, p.pieces[g.id]);
    const corners = [{x:b.minX,y:b.minY},{x:b.maxX,y:b.minY},{x:b.maxX,y:b.maxY},{x:b.minX,y:b.maxY}].map(v => rotate(v, g.angle));
    return { minX:Math.min(...corners.map(v=>v.x))+g.x, maxX:Math.max(...corners.map(v=>v.x))+g.x, minY:Math.min(...corners.map(v=>v.y))+g.y, maxY:Math.max(...corners.map(v=>v.y))+g.y };
  });
  for (let i=0;i<boxes.length;i++) for (let j=i+1;j<boxes.length;j++) {
    const a=boxes[i], b=boxes[j]; assert.ok(a.maxX<b.minX || b.maxX<a.minX || a.maxY<b.minY || b.maxY<a.minY);
  }
});

test('seeded pieces have flat outside edges and complementary internal curves', () => {
  const p = puzzle(); assert.deepEqual(p, puzzle());
  for (const piece of p.pieces) {
    const { row, col, edges } = piece;
    if (!row) assert.equal(edges[0], 0);
    if (!col) assert.equal(edges[3], 0);
    if (row === p.rows - 1) assert.equal(edges[2], 0);
    else assert.equal(edges[2], -p.pieces[piece.id + p.cols].edges[0]);
    if (col === p.cols - 1) assert.equal(edges[1], 0);
    else assert.equal(edges[1], -p.pieces[piece.id + 1].edges[3]);
    const path = pieceOutline(p.cellWidth, p.cellHeight, edges);
    assert.equal(path.at(-1).type, 'Z');
    assert.equal(path.filter(c => c.type === 'C').length, edges.filter(Boolean).length * 6);
    assert.equal(path.filter(c => c.type === 'L').length, edges.filter(edge => !edge).length);
  }
});
test('shared Bezier edges have identical control points when traversed in reverse', () => {
  const curves = (width, height, edges) => {
    const result = []; let previous;
    for (const command of pieceOutline(width, height, edges)) {
      if (command.type === 'C') result.push([previous, command.a, command.b, command.p]);
      if (command.type !== 'Z') previous = command.p;
    }
    return result;
  };
  for (const [width, height] of [[100, 100], [150, 100], [100, 150], [600, 37.5], [37.5, 600]]) for (const sign of [-1, 1]) {
    const right = curves(width, height, [0, sign, 0, 0]), left = curves(width, height, [0, 0, 0, -sign]).reverse();
    right.forEach((curve, i) => curve.forEach((p, j) => near(p, { x: left[i][3-j].x + width, y: left[i][3-j].y })));
    const bottom = curves(width, height, [0, 0, sign, 0]), top = curves(width, height, [-sign, 0, 0, 0]).reverse();
    bottom.forEach((curve, i) => curve.forEach((p, j) => near(p, { x: top[i][3-j].x, y: top[i][3-j].y + height })));
  }
});
test('shoulders, neck and bulb stay smooth and inside the texture padding', () => {
  for (const [width, height] of [[100, 100], [600, 37.5], [37.5, 600]]) for (const sign of [-1, 1]) {
    const path = pieceOutline(width, height, [sign, -sign, sign, -sign]);
    const padding = Math.min(width, height) * .3;
    let previous = path[0].p, last;
    for (const command of path.slice(1)) {
      if (command.type !== 'C') continue;
      if (last && last % 6 !== 0) {
        const a = { x: previous.x - path[last].b.x, y: previous.y - path[last].b.y };
        const b = { x: command.a.x - previous.x, y: command.a.y - previous.y };
        assert.ok(Math.abs(a.x * b.y - a.y * b.x) < 1e-8, 'tangents meet without a kink');
        assert.ok(a.x * b.x + a.y * b.y > 0, 'tangents continue in the same direction');
      }
      for (const p of [command.a, command.b, command.p]) {
        assert.ok(p.x >= -padding && p.x <= width + padding);
        assert.ok(p.y >= -padding && p.y <= height + padding);
      }
      previous = command.p; last = (last ?? 0) + 1;
    }
  }
});
test('snapping requires actual neighbors, common orientation and close transforms', () => {
  const p = puzzle(), a = group(p, 0), b = group(p, 1), far = group(p, 11);
  p.groups.forEach((g, i) => Object.assign(g, { x: 1000 + i * 500, y: 1000, angle: 0 }));
  Object.assign(a, { x: 100, y: 200 }); Object.assign(far, { x: 100, y: 200 });
  assert.equal(snapGroup(p, a, 10), 0);
  Object.assign(b, { x: 105, y: 200, angle: 1 }); assert.equal(snapGroup(p, a, 10), 0);
  b.angle = 0; b.x = 111; assert.equal(snapGroup(p, a, 10), 0);
  b.x = 105; assert.equal(snapGroup(p, a, 10), 1);
  assert.deepEqual(a.pieces, [0, 1]); assert.equal(a.x, 105); assert.equal(p.groups.length, 11);
});
test('groups merge transitively and remain one rigid body through rotations', () => {
  const p = puzzle(); p.groups.forEach(g => Object.assign(g, { x: 200, y: 300, angle: 0 }));
  const a = group(p, 0); assert.equal(snapGroup(p, a, 10), 11); assert.equal(p.groups.length, 1);
  const pivot = groupCenter(p, a), initial = p.pieces.map(piece => pieceCenter(piece, a));
  rotateGroup(p, a, 1); near(groupCenter(p, a), pivot);
  p.pieces.forEach((piece, i) => {
    const offset = rotate({ x: initial[i].x - pivot.x, y: initial[i].y - pivot.y }, 1);
    near(pieceCenter(piece, a), { x: pivot.x + offset.x, y: pivot.y + offset.y });
  });
  for (let i = 0; i < 3; i++) rotateGroup(p, a, 1);
  p.pieces.forEach((piece, i) => near(pieceCenter(piece, a), initial[i]));
  assert.equal(a.pieces.length, 12);
});
test('rotation disabled is enforced in rules, including combined groups', () => {
  const p = puzzle(false); assert.ok(p.groups.every(g => g.angle === 0));
  const a = p.groups[0], before = structuredClone(a); assert.equal(rotateGroup(p, a, 1), false); assert.deepEqual(a, before);
});
test('supported dimensions include single-piece and 144-piece puzzles and reject invalid settings', () => {
  assert.equal(createPuzzle(1, 1, 2, false, 1).groups.length, 1);
  assert.equal(createPuzzle(12, 12, .75, true, 1).pieces.length, 144);
  for (const rows of [0, 13, 1.5, NaN]) assert.throws(() => createPuzzle(rows, 2, 1, false, 1));
  for (const aspect of [0, -1, Infinity]) assert.throws(() => createPuzzle(2, 2, aspect, false, 1));
});
test('saved preferences validate limits and required fields before restoring controls', () => {
  assert.ok(isJigsawPreferences({ rows: 12, cols: 1, allowRotation: true }));
  for (const value of [null, {}, { rows: 0, cols: 2, allowRotation: true }, { rows: 2, cols: 13, allowRotation: false }, { rows: 2, cols: 2, allowRotation: 'yes' }]) assert.equal(isJigsawPreferences(value), false);
});

test('UI preferences accept old saves and validate all supported languages and skins', () => {
  const base = { rows: 4, cols: 5, allowRotation: false };
  assert.ok(isJigsawPreferences(base));
  for (const language of LANGUAGES) for (const skin of ['wood', 'crystal', 'cosmos']) assert.ok(isJigsawPreferences({ ...base, language, skin }));
  for (const language of [null, 1, 'fr', {}, []]) assert.equal(isJigsawPreferences({ ...base, language }), false);
  for (const skin of [null, 1, 'missing', {}, []]) assert.equal(isJigsawPreferences({ ...base, skin }), false);
});

test('animated skins reuse both targets and repaint once when switched while paused', async t => {
  const { SkinLight } = await import('../jigsaw-puzzle/rendering/SkinLight.ts');
  const { createAuditGpuDevice, getAuditGpuDeviceState } = await import('../../../Engine/scripts/benchmark/real-renderer-audit-device.mjs');
  const device = createAuditGpuDevice(), audit = getAuditGpuDeviceState(device);
  const reduced = { matches: false }, previous = globalThis.matchMedia;
  globalThis.matchMedia = () => reduced;
  t.after(() => { if (previous) globalThis.matchMedia = previous; else delete globalThis.matchMedia; });
  const light = new SkinLight(device, 'cosmos');
  t.after(() => light.destroy());
  const frame = playing => light.update(40, playing, 1280, 720);
  assert.equal(frame(false), true);
  assert.equal(frame(false), false);
  for (const skin of ['crystal', 'cosmos', 'crystal', 'cosmos']) {
    light.select(skin);
    assert.equal(frame(false), true);
    light.select(skin);
    assert.equal(frame(false), false);
  }
  assert.equal(audit.getCallCount('device.createTexture'), 2);
  assert.equal(audit.getCallCount('device.createBuffer'), 1);
  assert.equal(audit.getCallCount('device.createShaderModule'), 2);
  assert.equal(frame(true), true);
  reduced.matches = true;
  assert.equal(frame(true), false);
  assert.equal(light.update(40, true, 390, 844), true);
  assert.equal(light.update(40, true, 390, 844), false);
});

test('every language covers the complete menu and settings vocabulary', () => {
  const keys = Object.keys(messages['zh-CN']).sort();
  for (const language of LANGUAGES) {
    assert.deepEqual(Object.keys(messages[language]).sort(), keys);
    for (const key of keys) assert.ok(text(language, key).trim().length > 0, `${language}: ${key}`);
  }
  assert.equal(text('zh-CN', 'title'), '星拼图');
});

test('arranging recovers faraway pieces and repeated clicks keep exactly the same bounded layout', () => {
  const p = puzzle(), identities = [...p.groups];
  p.groups.forEach((g, i) => { g.x = (i - 5) * 1e6; g.y = (5 - i) * 1e6; });
  p.moves = 37;
  const withoutPosition = group => Object.fromEntries(Object.entries(group).filter(([key]) => key !== "x" && key !== "y"));
  const properties = p.groups.map(group => structuredClone(withoutPosition(group)));
  arrangeGroups(p);
  const arranged = structuredClone(p.groups), bounds = puzzleBounds(p);
  assert.ok(bounds.maxX - bounds.minX < 5000 && bounds.maxY - bounds.minY < 5000);
  for (let i = 0; i < 30; i++) { arrangeGroups(p); assert.deepEqual(p.groups, arranged); }
  assert.deepEqual(p.groups.map(withoutPosition), properties);
  assert.ok(p.groups.every((g, i) => g === identities[i])); assert.equal(p.moves, 37);
});

test('arranging preserves joined rotated groups as rigid bodies', () => {
  const p = puzzle(); p.groups.forEach((g, i) => Object.assign(g, { x: i * 1000, y: 1000, angle: 0 }));
  const a = group(p, 0);
  for (const id of [1, 4]) Object.assign(group(p, id), { x: a.x, y: a.y });
  assert.equal(snapGroup(p, a, 1), 2); rotateGroup(p, a, 1);
  const members = [...a.pieces], before = a.pieces.map(id => pieceCenter(p.pieces[id], a)), moves = p.moves;
  arrangeGroups(p, .6);
  const after = a.pieces.map(id => pieceCenter(p.pieces[id], a));
  const delta = { x: after[0].x - before[0].x, y: after[0].y - before[0].y };
  before.forEach((p, i) => near(after[i], { x: p.x + delta.x, y: p.y + delta.y }));
  assert.deepEqual(a.pieces, members); assert.equal(a.angle, 1); assert.equal(p.moves, moves);
});

test('arranged group bounds do not overlap, including 144 pieces and extreme rectangular pieces', () => {
  for (const [rows, cols, aspect] of [[12, 12, 1.5], [1, 12, .1], [12, 1, 10]]) {
    const p = createPuzzle(rows, cols, aspect, true, 1042);
    arrangeGroups(p, .6);
    const padding = Math.min(p.cellWidth, p.cellHeight) * .3;
    const bounds = p.groups.map(g => {
      const centers = g.pieces.map(id => pieceCenter(p.pieces[id], g)), odd = g.angle % 2;
      const hw = (odd ? p.cellHeight : p.cellWidth) / 2 + padding, hh = (odd ? p.cellWidth : p.cellHeight) / 2 + padding;
      return { left: Math.min(...centers.map(c => c.x)) - hw, right: Math.max(...centers.map(c => c.x)) + hw,
        top: Math.min(...centers.map(c => c.y)) - hh, bottom: Math.max(...centers.map(c => c.y)) + hh };
    });
    for (let i = 0; i < bounds.length; i++) for (let j = i + 1; j < bounds.length; j++) {
      const a = bounds[i], b = bounds[j];
      assert.ok(a.right < b.left || b.right < a.left || a.bottom < b.top || b.bottom < a.top, `groups ${i} and ${j} overlap`);
    }
    const arranged = structuredClone(p.groups); arrangeGroups(p, .6); assert.deepEqual(p.groups, arranged);
  }
});

test('arranging a completed puzzle centers it without separating or rotating pieces', () => {
  const p = puzzle(); p.groups.forEach(g => Object.assign(g, { x: 200, y: 300, angle: 0 }));
  const a = p.groups[0]; snapGroup(p, a, 1); rotateGroup(p, a, 1);
  arrangeGroups(p); near(a, { x: 0, y: 0 });
  assert.equal(a.angle, 1); assert.equal(p.groups.length, 1); assert.equal(a.pieces.length, 12);
  const arranged = structuredClone(p); arrangeGroups(p); assert.deepEqual(p, arranged);
});
