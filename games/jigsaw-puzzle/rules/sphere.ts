import type { Group, Piece, Point, Puzzle } from './model';

export interface Vec3 extends Point { z: number }
export interface SphereFace { normal: Vec3; corners: Vec3[]; neighbors: number[] }
export type SphereCount = 32 | 42 | 92;
export interface SphereState { count: SphereCount; guided: boolean; yaw: number; pitch: number }
export const RADIUS = 200;
export const defaultSphere = (): SphereState => ({ count: 32, guided: true, yaw: .18, pitch: -.12 });
export const dot = (a: Vec3, b: Vec3) => a.x * b.x + a.y * b.y + a.z * b.z;
export const unit = (x: number, y: number, z: number): Vec3 => {
  const n = Math.hypot(x, y, z);
  return { x: x / n, y: y / n, z: z / n };
};
export function tangent(n: Vec3) {
  const right = Math.hypot(n.x, n.z) < 1e-8 ? { x: 1, y: 0, z: 0 } : unit(n.z, 0, -n.x);
  return { right, down: unit(n.y * right.z, n.z * right.x - n.x * right.z, -n.y * right.x) };
}
export function turn(n: Vec3, { yaw, pitch }: SphereState): Vec3 {
  const z = n.z * Math.cos(yaw) - n.x * Math.sin(yaw);
  return { x: n.x * Math.cos(yaw) + n.z * Math.sin(yaw),
    y: n.y * Math.cos(pitch) - z * Math.sin(pitch), z: z * Math.cos(pitch) + n.y * Math.sin(pitch) };
}

/** The 32-cell ball truncates each icosahedron edge at its thirds. Higher
 * resolutions use the dual of a frequency-2 or frequency-3 geodesic mesh. */
export function sphereFaces(count: SphereCount): SphereFace[] {
  const phi = (1 + Math.sqrt(5)) / 2;
  const base: Vec3[] = [];
  for (const a of [-1, 1]) for (const b of [-phi, phi]) base.push(unit(0, a, b), unit(a, b, 0), unit(b, 0, a));
  const cells: SphereFace[] = [];
  const index = new Map<string, number>();
  function cell(normal: Vec3) {
    const key = [normal.x, normal.y, normal.z].map(v => Math.round(v * 1e7)).join('/');
    if (!index.has(key)) {
      index.set(key, cells.length);
      cells.push({ normal, corners: [], neighbors: [] });
    }
    return index.get(key)!;
  }
  const corners = new Map<string, { vertex: Vec3; owners: Set<number> }>();
  function corner(key: string, vertex: Vec3, ...ids: number[]) {
    if (!corners.has(key)) corners.set(key, { vertex, owners: new Set() });
    const entry = corners.get(key)!;
    for (const id of ids) entry.owners.add(id);
  }
  function triangle(i: number, j: number, k: number) {
    const [a, b, c] = [cells[i]!.normal, cells[j]!.normal, cells[k]!.normal];
    corner([i,j,k].sort().join('/'), unit(a.x+b.x+c.x, a.y+b.y+c.y, a.z+b.z+c.z), i, j, k);
  }
  base.forEach(cell);
  for (const [i, a] of base.entries()) for (const [j, b] of base.entries()) for (const [k, c] of base.entries()) {
    if (i >= j || j >= k || Math.min(dot(a,b), dot(b,c), dot(c,a)) < .44) continue;
    if (count === 32) {
      const face = cell(unit(a.x+b.x+c.x, a.y+b.y+c.y, a.z+b.z+c.z));
      for (const p of [i,j,k]) for (const q of [i,j,k]) if (p !== q) {
        const u = base[p]!, v = base[q]!;
        corner(p + '/' + q, unit(2*u.x+v.x, 2*u.y+v.y, 2*u.z+v.z), p, face);
      }
    } else {
      const f = count === 42 ? 2 : 3;
      const at = (s: number, t: number) => cell(unit(a.x*(f-s-t)+b.x*s+c.x*t,
        a.y*(f-s-t)+b.y*s+c.y*t, a.z*(f-s-t)+b.z*s+c.z*t));
      for (let s = 0; s < f; s++) for (let t = 0; s+t < f; t++) {
        triangle(at(s,t), at(s+1,t), at(s,t+1));
        if (s+t+1 < f) triangle(at(s+1,t), at(s+1,t+1), at(s,t+1));
      }
    }
  }
  for (const { vertex, owners } of corners.values()) for (const id of owners) {
    const face = cells[id]!;
    face.corners.push(vertex);
    for (const other of owners) if (other !== id && !face.neighbors.includes(other)) face.neighbors.push(other);
  }
  for (const face of cells) {
    const { right, down } = tangent(face.normal);
    const angle = (v: Vec3) => Math.atan2(dot(v, down), dot(v, right));
    face.corners.sort((a, b) => angle(a) - angle(b));
  }
  return cells;
}

// Tray positions use the same world units as the globe. Portrait layout swaps the two axes.
export function tray(count: SphereCount) {
  const columns = count === 32 ? 3 : count === 42 ? 3 : 5;
  const rows = Math.ceil(count / 2 / columns);
  const step = RADIUS * 2.22 / rows;
  return { columns, rows, step, extent: RADIUS * 1.12 + columns * step };
}
export function validTraySlots(count: SphereCount, groups: Group[]): boolean {
  const { columns, rows, step } = tray(count);
  const slots = new Set<string>();
  for (const { x, y } of groups) {
    if (x === 0 && y === 0) continue;
    const col = 2*(Math.abs(x)-RADIUS*1.12)/step, row = 2*y/step;
    if (Math.abs(col-Math.round(col))>1e-6 || Math.abs(row-Math.round(row))>1e-6 ||
        Math.round(col)<1 || Math.round(col)>=2*columns || Math.abs(Math.round(row))>=rows) return false;
    const key = [Math.sign(x),Math.round(col),Math.round(row)].join('/');
    if (slots.has(key)) return false;
    slots.add(key);
  }
  return true;
}
export function arrangeSphere(puzzle: Puzzle) {
  const { columns, step } = tray(puzzle.sphere!.count);
  const loose = puzzle.groups.filter(g => g.x !== 0 || g.y !== 0).sort((a,b) => a.order-b.order);
  loose.forEach((group,i) => {
    const total = Math.ceil((loose.length-i%2)/2), rows = Math.ceil(total/columns);
    const missing = rows*columns-total, first = Math.floor(missing/2);
    const slot = Math.floor(i/2)+first, row = Math.floor(slot/columns);
    // Distribute unused places equally between the first and last rows.
    const shift = (row === rows-1 ? (missing-first)/2 : 0) - (row === 0 ? first/2 : 0);
    group.x = (i%2 ? 1 : -1) * (RADIUS * 1.12 + (slot%columns+.5+shift)*step);
    group.y = (row - (rows-1)/2)*step;
  });
}
export function createSpherePuzzle(rows: number, cols: number, state: SphereState, seed: number): Puzzle {
  const faces = sphereFaces(state.count);
  const pieces: Piece[] = faces.map((face, id) => ({ id, row: 0, col: id, center: { x: 0, y: 0 },
    edges: [0,0,0,0], neighbors: face.neighbors, face }));
  const groups: Group[] = pieces.map(({ id }) => ({ id, pieces: [id], angle: 0, x: 1, y: 0, order: id }));
  for (let i = groups.length - 1; i > 0; i--) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    const j = Math.floor(seed / 4294967296 * (i+1));
    [groups[i]!.order, groups[j]!.order] = [groups[j]!.order, groups[i]!.order];
  }
  const step = tray(state.count).step;
  const puzzle: Puzzle = { rows, cols, width: 2*RADIUS, height: 2*RADIUS, cellWidth: step, cellHeight: step,
    allowRotation: false, cutStyle: 'sphere', sphere: { ...state }, pieces, groups, moves: 0 };
  arrangeSphere(puzzle);
  return puzzle;
}
export function trayPosition(group: Group, portrait: boolean): Point {
  return portrait ? { x: group.y, y: group.x } : { x: group.x, y: group.y };
}
export function targetPosition(face: SphereFace, state: SphereState) {
  const p = turn(face.normal, state);
  return { x: p.x * RADIUS, y: p.y * RADIUS, z: p.z };
}
export function placeSpherePiece(puzzle: Puzzle, group: Group, point: Point): boolean {
  if (group.x === 0 && group.y === 0) return false;
  const target = targetPosition(puzzle.pieces[group.id]!.face!, puzzle.sphere!);
  if (target.z <= .08 || Math.hypot(point.x-target.x, point.y-target.y) > puzzle.cellWidth * .79) return false;
  // Test in 3D too. Adjacent cells can project almost on top of one another at the limb.
  const z = Math.sqrt(Math.max(0, RADIUS*RADIUS-point.x*point.x-point.y*point.y));
  if (Math.hypot(point.x-target.x, point.y-target.y, z-target.z*RADIUS) > puzzle.cellWidth*.94) return false;
  group.x = group.y = 0; puzzle.moves++;
  return true;
}
