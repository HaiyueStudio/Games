import { arrangeSphere, createSpherePuzzle, defaultSphere, type SphereFace, type SphereState } from './sphere';
import { impactFracture, refinedImpactFracture, radialImpactFracture, voronoiCells, shareEdge } from './glass';
export type CutStyle = 'classic' | 'glass' | 'sphere';
export type GlassPattern = 'impact' | 'impact-v2' | 'impact-v3' | 'voronoi';
export interface Point { x: number; y: number }
export interface Piece { id: number; row: number; col: number; center: Point; edges: readonly [number, number, number, number]; polygon?: Point[]; neighbors?: number[]; face?: SphereFace }
export interface Group extends Point { id: number; angle: number; pieces: number[]; order: number }
export interface Puzzle {
  rows: number; cols: number; width: number; height: number; cellWidth: number; cellHeight: number;
  allowRotation: boolean; pieces: Piece[]; groups: Group[]; moves: number; cutStyle: CutStyle; sphere?: SphereState; glassPattern?: GlassPattern; impact?: Point;
}
export interface Bounds { minX: number; minY: number; maxX: number; maxY: number }
export const normalizeAngle = (angle: number): number => ((angle % 4) + 4) % 4;
export function rotate(point: Point, angle: number): Point {
  switch (normalizeAngle(angle)) {
    case 1: return { x: -point.y, y: point.x };
    case 2: return { x: -point.x, y: -point.y };
    case 3: return { x: point.y, y: -point.x };
    default: return { ...point };
  }
}
function random(seed: number): () => number {
  let state = seed >>> 0;
  return () => { state = (Math.imul(state, 1664525) + 1013904223) >>> 0; return state / 4294967296; };
}
export function createPuzzle(rows: number, cols: number, aspect: number, allowRotation: boolean, seed: number, cutStyle: CutStyle = 'classic', glassPattern: GlassPattern = 'impact-v3', sphere: SphereState = defaultSphere()): Puzzle {
  if (![rows, cols].every(n => Number.isInteger(n) && n >= 1 && n <= 12) || !Number.isFinite(aspect) || aspect <= 0) throw new Error('Invalid puzzle dimensions');
  if (cutStyle === 'sphere') return createSpherePuzzle(rows, cols, sphere, seed);
  const width = Math.min(600, 450 * aspect), height = width / aspect;
  const cellWidth = width / cols, cellHeight = height / rows, rng = random(seed);
  const pieces: Piece[] = [];
  for (let row = 0; row < rows; row++) for (let col = 0; col < cols; col++) {
    const id = row * cols + col;
    pieces.push({ id, row, col, center: { x: (col + .5) * cellWidth - width / 2, y: (row + .5) * cellHeight - height / 2 },
      edges: [row ? -pieces[id - cols]!.edges[2] : 0, col < cols - 1 ? (rng() < .5 ? -1 : 1) : 0,
        row < rows - 1 ? (rng() < .5 ? -1 : 1) : 0, col ? -pieces[id - 1]!.edges[1] : 0] });
  }
  if (cutStyle !== 'classic' && cutStyle !== 'glass') throw new Error('Invalid cut style');
  let impact: Point | undefined;
  if (cutStyle === 'glass') {
    if (glassPattern !== 'impact' && glassPattern !== 'impact-v2' && glassPattern !== 'impact-v3' && glassPattern !== 'voronoi') throw new Error('Invalid glass pattern');
    const fracture = glassPattern === 'impact-v3' ? radialImpactFracture(rows * cols, width, height, rng)
      : glassPattern === 'impact-v2' ? refinedImpactFracture(rows * cols, width, height, rng) : glassPattern === 'impact' ? impactFracture(rows * cols, width, height, rng) : null;
    const cells = fracture?.cells ?? voronoiCells(rows, cols, width, height, rng); impact = fracture?.impact;
    pieces.forEach((piece, id) => {
      piece.polygon = cells[id]!;
      const xs = piece.polygon.map(p => p.x), ys = piece.polygon.map(p => p.y);
      piece.center = { x: (Math.min(...xs) + Math.max(...xs)) / 2, y: (Math.min(...ys) + Math.max(...ys)) / 2 };
      piece.neighbors = [];
    });
    for (let i = 0; i < pieces.length; i++) for (let j = i + 1; j < pieces.length; j++) if (shareEdge(cells[i]!, cells[j]!)) {
      pieces[i]!.neighbors!.push(j); pieces[j]!.neighbors!.push(i);
    }
  }
  const puzzle: Puzzle = { rows, cols, width, height, cellWidth, cellHeight, allowRotation, pieces, groups: [], moves: 0, cutStyle,
    ...(cutStyle === 'glass' ? { glassPattern } : {}), ...(impact ? { impact } : {}) };
  scatter(puzzle, seed ^ 0x7f4a7c15);
  if (cutStyle === 'glass') arrangeGroups(puzzle);
  return puzzle;
}
export function pieceBounds(puzzle: Puzzle, piece: Piece): Bounds {
  return piece.polygon ? { minX: Math.min(...piece.polygon.map(p => p.x)), minY: Math.min(...piece.polygon.map(p => p.y)),
    maxX: Math.max(...piece.polygon.map(p => p.x)), maxY: Math.max(...piece.polygon.map(p => p.y)) }
    : { minX: piece.center.x - puzzle.cellWidth / 2, minY: piece.center.y - puzzle.cellHeight / 2,
      maxX: piece.center.x + puzzle.cellWidth / 2, maxY: piece.center.y + puzzle.cellHeight / 2 };
}
export function areNeighbors(puzzle: Puzzle, i: number, j: number): boolean {
  const p = puzzle.pieces[i]!, q = puzzle.pieces[j]!;
  return p.neighbors ? p.neighbors.includes(j) : Math.abs(p.row - q.row) + Math.abs(p.col - q.col) === 1;
}
export function isGroupPlaced(group: Group): boolean { return group.angle === 0 && Math.hypot(group.x, group.y) < 1e-6; }
export function placedPieces(puzzle: Puzzle): number { return puzzle.groups.filter(isGroupPlaced).reduce((sum, group) => sum + group.pieces.length, 0); }
export function puzzleProgress(puzzle: Puzzle): number {
  const count = puzzle.pieces.length;
  if (puzzle.cutStyle !== 'classic') return placedPieces(puzzle) / count;
  return count === 1 ? 1 : (count - puzzle.groups.length) / (count - 1);
}
export function isPuzzleComplete(puzzle: Puzzle): boolean { return puzzle.sphere ? puzzle.groups.every(isGroupPlaced) : puzzle.groups.length === 1 && (puzzle.cutStyle !== 'glass' || isGroupPlaced(puzzle.groups[0]!)); }
export function scatter(puzzle: Puzzle, seed: number): void {
  const rng = random(seed), ids = puzzle.pieces.map(p => p.id);
  for (let i = ids.length - 1; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); [ids[i], ids[j]] = [ids[j]!, ids[i]!]; }
  const columns = Math.ceil(Math.sqrt(ids.length * 1.55)), rows = Math.ceil(ids.length / columns);
  const extent = Math.max(puzzle.cellWidth, puzzle.cellHeight);
  const dx = Math.max(140, (puzzle.allowRotation ? extent : puzzle.cellWidth) * 1.6 + 12);
  const dy = Math.max(130, (puzzle.allowRotation ? extent : puzzle.cellHeight) * 1.6 + 12);
  puzzle.groups = ids.map((id, index) => {
    const angle = puzzle.allowRotation ? Math.floor(rng() * 4) : 0, center = rotate(puzzle.pieces[id]!.center, angle);
    return { id, pieces: [id], angle, order: index,
      x: (index % columns - (columns - 1) / 2) * dx + (rng() - .5) * 12 - center.x,
      y: (Math.floor(index / columns) - (rows - 1) / 2) * dy + (rng() - .5) * 12 - center.y };
  });
  puzzle.moves = 0;
}
export function pieceCenter(piece: Piece, group: Group): Point {
  const p = rotate(piece.center, group.angle); return { x: group.x + p.x, y: group.y + p.y };
}
export function groupCenter(puzzle: Puzzle, group: Group): Point {
  const centers = group.pieces.map(id => pieceCenter(puzzle.pieces[id]!, group));
  return { x: centers.reduce((sum, p) => sum + p.x, 0) / centers.length, y: centers.reduce((sum, p) => sum + p.y, 0) / centers.length };
}
/** Pack the current rigid groups from their local bounds, independent of previous positions. */
export function arrangeGroups(puzzle: Puzzle, aspect = 1.55): void {
  if (puzzle.sphere) { arrangeSphere(puzzle); return; }
  const padding = Math.min(puzzle.cellWidth, puzzle.cellHeight) * .3;
  const gap = Math.max(12, Math.min(puzzle.cellWidth, puzzle.cellHeight) * .14);
  const items = puzzle.groups.filter(group => puzzle.cutStyle !== 'glass' || !isGroupPlaced(group)).map(group => {
    const bounds: Bounds = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };
    for (const id of group.pieces) {
      const b = pieceBounds(puzzle, puzzle.pieces[id]!);
      for (const corner of [{ x: b.minX, y: b.minY }, { x: b.maxX, y: b.minY }, { x: b.maxX, y: b.maxY }, { x: b.minX, y: b.maxY }]) {
        const point = rotate(corner, group.angle);
        bounds.minX = Math.min(bounds.minX, point.x - padding); bounds.maxX = Math.max(bounds.maxX, point.x + padding);
        bounds.minY = Math.min(bounds.minY, point.y - padding); bounds.maxY = Math.max(bounds.maxY, point.y + padding);
      }
    }
    return { group, bounds, width: bounds.maxX - bounds.minX, height: bounds.maxY - bounds.minY, x: 0, y: 0 };
  }).sort((a, b) => b.height - a.height || b.width - a.width || a.group.id - b.group.id);
  if (!items.length) return;
  const area = items.reduce((sum, item) => sum + (item.width + gap) * (item.height + gap), 0);
  const targetWidth = Math.max(...items.map(item => item.width), Math.sqrt(area * Math.max(.4, Math.min(2.5, aspect))));
  let x = 0, y = 0, rowHeight = 0, width = 0;
  for (const item of items) {
    if (x > 0 && x + item.width > targetWidth) { x = 0; y += rowHeight + gap; rowHeight = 0; }
    item.x = x; item.y = y;
    width = Math.max(width, x + item.width); rowHeight = Math.max(rowHeight, item.height); x += item.width + gap;
  }
  const height = y + rowHeight;
  for (const item of items) {
    item.group.x = item.x - width / 2 - item.bounds.minX;
    item.group.y = item.y - height / 2 - item.bounds.minY;
  }
  if (puzzle.cutStyle === 'glass') {
    // Keep the picture empty at the start: two trays beside the target window.
    // Exact placements survive tidying; connected groups remain rigid.
    const sides = [items.filter((_, i) => i % 2 === 0), items.filter((_, i) => i % 2 === 1)];
    sides.forEach((side, index) => {
      if (!side.length) return;
      const trayWidth = Math.max(...side.map(item => item.width), Math.sqrt(side.reduce((sum, item) => sum + (item.width + gap) * (item.height + gap), 0) * .85));
      let left = 0, top = 0, rowHeight = 0, usedWidth = 0;
      for (const item of side) {
        if (left > 0 && left + item.width > trayWidth) { left = 0; top += rowHeight + gap; rowHeight = 0; }
        item.x = left; item.y = top; left += item.width + gap; usedWidth = Math.max(usedWidth, left - gap); rowHeight = Math.max(rowHeight, item.height);
      }
      const trayHeight = top + rowHeight;
      for (const item of side) {
        item.group.x = item.x + (index === 0 ? -puzzle.width / 2 - gap - usedWidth : puzzle.width / 2 + gap) - item.bounds.minX;
        item.group.y = item.y - trayHeight / 2 - item.bounds.minY;
      }
    });
  }
}
export function rotateGroup(puzzle: Puzzle, group: Group, steps: number): boolean {
  if (!puzzle.allowRotation) return false;
  const pivot = groupCenter(puzzle, group), oldAngle = group.angle;
  const localPivot = rotate({ x: pivot.x - group.x, y: pivot.y - group.y }, -oldAngle);
  group.angle = normalizeAngle(oldAngle + steps);
  const next = rotate(localPivot, group.angle);
  group.x = pivot.x - next.x; group.y = pivot.y - next.y;
  puzzle.moves++;
  return true;
}
function adjacent(puzzle: Puzzle, a: Group, b: Group): boolean {
  return a.pieces.some(i => b.pieces.some(j => {
    return areNeighbors(puzzle, i, j);
  }));
}
/** All members share one rigid transform in solved-image coordinates. */
export function snapGroup(puzzle: Puzzle, moving: Group, tolerance: number): number {
  let merged = 0;
  for (;;) {
    const target = puzzle.groups.filter(g => g !== moving && g.angle === moving.angle && adjacent(puzzle, moving, g)
      && Math.hypot(g.x - moving.x, g.y - moving.y) <= tolerance)
      .sort((a, b) => Math.hypot(a.x - moving.x, a.y - moving.y) - Math.hypot(b.x - moving.x, b.y - moving.y))[0];
    if (!target) break;
    moving.x = target.x; moving.y = target.y;
    moving.pieces.push(...target.pieces); merged += target.pieces.length;
    puzzle.groups.splice(puzzle.groups.indexOf(target), 1);
  }
  // The faint image frame is an optional alignment aid, not a lock on assembled groups.
  if (moving.angle === 0 && Math.hypot(moving.x, moving.y) <= tolerance) { moving.x = 0; moving.y = 0; }
  return merged;
}
export function puzzleBounds(puzzle: Puzzle): Bounds {
  const bounds = { minX: -puzzle.width / 2, maxX: puzzle.width / 2, minY: -puzzle.height / 2, maxY: puzzle.height / 2 };
  for (const group of puzzle.groups) for (const id of group.pieces) {
    const b = pieceBounds(puzzle, puzzle.pieces[id]!), padding = Math.min(puzzle.cellWidth, puzzle.cellHeight) * .3;
    for (const corner of [{ x: b.minX, y: b.minY }, { x: b.maxX, y: b.minY }, { x: b.maxX, y: b.maxY }, { x: b.minX, y: b.maxY }]) {
      const p = rotate(corner, group.angle);
      bounds.minX = Math.min(bounds.minX, p.x + group.x - padding); bounds.maxX = Math.max(bounds.maxX, p.x + group.x + padding);
      bounds.minY = Math.min(bounds.minY, p.y + group.y - padding); bounds.maxY = Math.max(bounds.maxY, p.y + group.y + padding);
    }
  }
  return bounds;
}
