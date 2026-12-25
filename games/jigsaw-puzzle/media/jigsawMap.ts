import { areNeighbors, pieceBounds, type Point, type Puzzle } from '../rules/model';
import { pieceOutline } from '../rules/outline';
import { dot, type Vec3 } from '../rules/sphere';

// One RGBA8 channel. The first rows change during play. Everything below is immutable.
export const MAP_SIZE = 512, STATE_ROWS = 16, MAX_PIECES = 144;
export const MAP_ROW = STATE_ROWS + MAX_PIECES, INPUT_HEIGHT = MAP_ROW + MAP_SIZE;

/** Scan-convert the actual shared Bezier boundaries, without antialiasing numeric IDs. */
function flatMapIds(puzzle: Puzzle, pixels: Uint8Array): void {
  const size = MAP_SIZE;
  for (const piece of puzzle.pieces) {
    const { minX, minY } = pieceBounds(puzzle, piece);
    const rows: number[][] = [];
    const edge = (a: Point, b: Point) => {
      const y0 = (a.y / puzzle.height + .5) * size, y1 = (b.y / puzzle.height + .5) * size;
      for (let y = Math.max(0, Math.ceil(Math.min(y0, y1) - .5)); y < size && y + .5 < Math.max(y0, y1); y++) {
        const x = a.x + (b.x - a.x) * (y + .5 - y0) / (y1 - y0);
        (rows[y] ??= []).push(Math.ceil((x / puzzle.width + .5) * size - .5));
      }
    };
    if (piece.polygon) {
      const polygon = piece.polygon;
      polygon.forEach((p, i) => edge(p, polygon[(i + 1) % polygon.length]!));
    } else {
      const local = (p: Point) => ({ x: minX + p.x, y: minY + p.y });
      let from = { x: minX, y: minY };
      for (const cmd of pieceOutline(puzzle.cellWidth, puzzle.cellHeight, piece.edges)) {
        if (cmd.type === 'Z' || cmd.type === 'M') continue;
        const end = local(cmd.p);
        if (cmd.type === 'C') {
          const a = local(cmd.a), b = local(cmd.b), start = from;
          for (let k = 1; k <= 16; k++) {
            const t = k / 16, u = 1 - t;
            const coord = (axis: 'x' | 'y') => u ** 3 * start[axis] + 3 * u * t * (u * a[axis] + t * b[axis]) + t ** 3 * end[axis];
            const next = { x: coord('x'), y: coord('y') };
            edge(from, next); from = next;
          }
        } else edge(from, end);
        from = end;
      }
    }
    rows.forEach((xs, y) => {
      xs.sort((a, b) => a - b);
      for (let i = 0; i + 1 < xs.length; i += 2)
        for (let x = Math.max(0, xs[i]!); x < Math.min(size, xs[i + 1]!); x++) pixels[(y * size + x) * 4] = piece.id + 1;
    });
  }
}

function inward(a: Vec3, b: Vec3, normal: Vec3): Vec3 {
  const n = { x: a.y*b.z - a.z*b.y, y: a.z*b.x - a.x*b.z, z: a.x*b.y - a.y*b.x };
  return dot(n, normal) > 0 ? n : { x: -n.x, y: -n.y, z: -n.z };
}

// Test great-circle half-spaces, including the two poles and the longitude seam.
// Adjacent texels almost always share a face, so try the last one first.
function sphereMapIds(puzzle: Puzzle, pixels: Uint8Array): void {
  const planes = puzzle.pieces.map(({ face }) => face!.corners.map((p, i, corners) =>
    inward(p, corners[(i + 1) % corners.length]!, face!.normal)));
  const d = { x: 0, y: 0, z: 0 };
  const inside = (edges: Vec3[]) => {
    for (const edge of edges) if (dot(d, edge) < -1e-9) return false;
    return true;
  };
  let id = 0;
  for (let y = 0; y < MAP_SIZE; y++) {
    const lat = ((y + .5) / MAP_SIZE - .5) * Math.PI, radius = Math.cos(lat);
    d.y = Math.sin(lat);
    for (let x = 0; x < MAP_SIZE; x++) {
      const lon = ((x + .5) / MAP_SIZE - .5) * Math.PI * 2;
      d.x = radius * Math.sin(lon); d.z = radius * Math.cos(lon);
      if (!inside(planes[id]!)) id = planes.findIndex(inside);
      if (id < 0) throw new Error('球面拼图存在未覆盖区域');
      pixels[(y * MAP_SIZE + x) * 4] = id + 1;
    }
  }
}

export function buildJigsawMap(puzzle: Puzzle): Uint8Array<ArrayBuffer> {
  if (puzzle.pieces.length > MAX_PIECES) throw new Error('拼图交互数据超出上限');
  const data = new Uint8Array((INPUT_HEIGHT - STATE_ROWS) * MAP_SIZE * 4);
  for (const a of puzzle.pieces) for (const b of puzzle.pieces)
    if (areNeighbors(puzzle, a.id, b.id)) data[(a.id * MAP_SIZE + b.id) * 4] = 255;
  const pixels = data.subarray(MAX_PIECES * MAP_SIZE * 4);
  if (puzzle.sphere) sphereMapIds(puzzle, pixels);
  else flatMapIds(puzzle, pixels);
  return data;
}
