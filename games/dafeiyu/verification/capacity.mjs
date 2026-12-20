import assert from 'node:assert/strict';
import { deflateSync } from 'node:zlib';

// Build a native room in memory, then enter through the real file picker handler.
function room(side, count, unique) {
  const word = value => { const b = Buffer.alloc(2); b.writeUInt16LE(value); return b; };
  const dword = value => { const b = Buffer.alloc(4); b.writeUInt32LE(value); return b; };
  const grid = Buffer.alloc(side * side * 2, 255);
  for (let i = 0; i < count; i++) grid.writeUInt16LE(50000 + (unique ? i : 0), 2 * i);
  const bytes = deflateSync(grid);
  const layer = Buffer.concat([word(1), dword(side), dword(side), Buffer.alloc(33), Buffer.from('MAIN'), dword(bytes.length), bytes]);
  return Buffer.concat([Buffer.from('ACHTUNG!'), word(0x0105), Buffer.from('LAYR'), dword(layer.length), layer]).toString('base64');
}

export async function verifyCapacity(evaluate, until, render) {
  const open = async (id, side, count = 0, unique = false, metadata = '[general]') => {
    await evaluate(`(() => {
      const files = new DataTransfer();
      const bytes = Uint8Array.from(atob("${room(side, count, unique)}"), c => c.charCodeAt(0));
      files.items.add(new File([bytes], "${id}.l"));
      files.items.add(new File([${JSON.stringify(metadata)}], "${id}.ld"));
      const input = document.getElementById('level-pair');
      input.files = files.files;
      input.dispatchEvent(new Event('change'));
    })()`);
    await until(`__dafeiyu.current === "${id}" && !__dafeiyu.library`);
    await render();
    return evaluate('__dafeiyu.animation');
  };
  for (const side of [127, 128, 256]) assert.equal((await open('empty' + side, side)).grid, true);
  // A clear marker uses halo, ring and checkmark on the same page, interleaved
  // with animated flags. 5,600 markers exceed one instance buffer.
  const markers = Array.from({ length: 5600 }, (_, i) =>
    `${i}file=next\n${i}x=${i % 80}\n${i}y=${Math.floor(i / 80)}\n${i}state=3`).join('\n');
  const map = await open('markers', 80, 0, false, '[general]\nleveltype=1\n[levels]\n' + markers);
  assert.equal(map.clearedMarkers, 5600);
  assert.equal(map.ambient.flags, 5600);
  await render();
  const many = await open('unique', 110, 12000, true);
  assert.ok(many.labels * 160 * 160 * 4 <= 16 * 1024 * 1024);
  assert.equal(many.placeholders, 12000 - many.labels + 1);
  const repeated = await open('repeat', 110, 12000);
  assert.equal(repeated.labels, 1);
  assert.equal(repeated.placeholders, 0);
  assert.equal((await open('small', 12)).grid, false);
}
