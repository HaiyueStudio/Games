import { createPuzzle, type CutStyle, type GlassPattern, type Group, type Puzzle } from '../rules/model';
import { validTraySlots, type SphereState } from '../rules/sphere';
import { isWallpaper, isSavedVideo, isSavedHya, type WallpaperSettings, type SavedVideo, type SavedHya } from '../media/settings';
import { isJigsawPreferences, type JigsawPreferences } from './preferences';

export interface JigsawSavedImage { dataUrl: string; width: number; height: number }
export interface JigsawSaveData extends JigsawPreferences {
  seed: number;
  image: JigsawSavedImage;
  groups: Group[];
  moves: number;
  cutStyle?: CutStyle;
  sphere?: SphereState;
  glassPattern?: GlassPattern;
  glassFused?: boolean;
  wallpaper?: WallpaperSettings;
  video?: SavedVideo;
  animation?: SavedHya;
}
export interface JigsawProgressData extends Omit<JigsawSaveData, 'image' | 'video' | 'animation'> {
  storage: 'jigsaw-progress@2';
  mediaId: string;
  image: { width: number; height: number };
}

const record = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const integer = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;

// Only the latest game's immutable adjacency is retained. Piece positions and groups never enter this cache.
let topology: { key: string; neighbors: readonly (readonly number[])[] } | undefined;
function glassNeighbors(rows: number, cols: number, width: number, height: number, seed: number, pattern: GlassPattern) {
  const key = [rows, cols, width, height, seed, pattern].join('/');
  if (topology?.key !== key) {
    const puzzle = createPuzzle(rows, cols, width / height, false, seed, 'glass', pattern);
    topology = { key, neighbors: puzzle.pieces.map(piece => piece.neighbors!) };
  }
  return topology.neighbors;
}

/** Reject incomplete partitions and disconnected groups before rebuilding any rendering resources. */
export function isJigsawSaveData(value: unknown): value is JigsawSaveData {
  return isJigsawData(value, true);
}
export function isJigsawProgressData(value: unknown): value is JigsawProgressData {
  return record(value) && value.storage === 'jigsaw-progress@2' && typeof value.mediaId === 'string' && /^[a-zA-Z0-9-]{1,80}$/.test(value.mediaId) && isJigsawData(value, false);
}
function isJigsawData(value: unknown, embedded: boolean): boolean {
  if (!record(value) || !isJigsawPreferences(value)) return false;
  const { rows, cols, allowRotation } = value;
  const data = value as unknown as Record<string, unknown>;
  if (!integer(data.seed) || data.seed > 0xffffffff || !integer(data.moves) || !record(data.image)) return false;
  const image = data.image;
  if (![image.width, image.height].every(n => integer(n) && n >= 1 && n <= 1400)) return false;
  if (embedded ? typeof image.dataUrl !== 'string' || !image.dataUrl.startsWith('data:image/png;base64,') || image.dataUrl.length <= 22 || image.dataUrl.length > 12 * 1024 * 1024
    : image.dataUrl !== undefined || data.video !== undefined || data.animation !== undefined) return false;
  let count = rows * cols;
  if (data.cutStyle === 'sphere') {
    const s = data.sphere;
    if (allowRotation || !record(s) || (s.count !== 32 && s.count !== 42 && s.count !== 92) || typeof s.guided !== 'boolean'
      || typeof s.yaw !== 'number' || !Number.isFinite(s.yaw) || Math.abs(s.yaw) > 2*Math.PI
      || typeof s.pitch !== 'number' || !Number.isFinite(s.pitch) || Math.abs(s.pitch) > Math.PI/2) return false;
    count = s.count;
  } else if (data.sphere !== undefined || (data.cutStyle !== undefined && data.cutStyle !== 'classic' && data.cutStyle !== 'glass')) return false;
  if (data.glassPattern !== undefined && (data.cutStyle !== 'glass' || (data.glassPattern !== 'impact' && data.glassPattern !== 'impact-v2' && data.glassPattern !== 'impact-v3' && data.glassPattern !== 'voronoi'))) return false;
  if (data.wallpaper !== undefined && !isWallpaper(data.wallpaper)) return false;
  if (data.video !== undefined && !isSavedVideo(data.video)) return false;
  if (data.animation !== undefined && (!isSavedHya(data.animation) || data.video !== undefined)) return false;
  if (!Array.isArray(data.groups) || !data.groups.length || data.groups.length > count) return false;
  if (data.cutStyle === 'sphere' && data.groups.length !== count) return false;
  if (data.glassFused !== undefined && (typeof data.glassFused !== 'boolean' || data.cutStyle !== 'glass' || (data.glassFused && data.groups.length !== 1))) return false;
  const seen = new Set<number>(), orders = new Set<number>();
  for (const group of data.groups) {
    if (!record(group) || !integer(group.id) || !integer(group.order) || orders.has(group.order)
      || !integer(group.angle) || group.angle > 3 || (!allowRotation && group.angle !== 0)
      || ![group.x, group.y].every(n => typeof n === 'number' && Number.isFinite(n) && Math.abs(n) <= 1e7)
      || !Array.isArray(group.pieces) || !group.pieces.length || group.pieces.length > count || !group.pieces.includes(group.id)) return false;
    orders.add(group.order);
    for (const id of group.pieces) {
      if (!integer(id) || id >= count || seen.has(id)) return false;
      seen.add(id);
    }
  }
  if (seen.size !== count) return false;
  if (data.cutStyle === 'sphere') return validTraySlots((data.sphere as SphereState).count, data.groups as Group[]);
  if (data.groups.length === count) return true;
  const neighbors = data.cutStyle === 'glass'
    ? glassNeighbors(rows, cols, image.width as number, image.height as number, data.seed, data.glassPattern ?? 'voronoi') : null;
  for (const group of data.groups as Group[]) {
    if (group.pieces.length === 1) continue;
    const members = new Set(group.pieces);
    const queue = [group.id]; members.delete(group.id);
    for (const id of queue) for (const next of members) {
      if (neighbors ? !neighbors[id]!.includes(next) : Math.abs(Math.floor(id / cols) - Math.floor(next / cols)) + Math.abs(id % cols - next % cols) !== 1) continue;
      queue.push(next); members.delete(next);
    }
    if (members.size) return false;
  }
  return true;
}

export function captureJigsawSave(puzzle: Puzzle, seed: number, image: JigsawSavedImage, wallpaper?: WallpaperSettings, video?: SavedVideo, glassFused = false, animation?: SavedHya): JigsawSaveData {
  return { rows: puzzle.rows, cols: puzzle.cols, allowRotation: puzzle.allowRotation, seed, image: { ...image },
    groups: structuredClone(puzzle.groups), moves: puzzle.moves, cutStyle: puzzle.cutStyle,
    ...(puzzle.sphere ? { sphere: { ...puzzle.sphere } } : {}),
    ...(puzzle.glassPattern ? { glassPattern: puzzle.glassPattern } : {}),
    ...(puzzle.cutStyle === 'glass' && glassFused ? { glassFused: true } : {}),
    ...(wallpaper ? { wallpaper: { ...wallpaper } } : {}), ...(video ? { video: { ...video } } : {}), ...(animation ? { animation: { ...animation } } : {}) };
}

/** Recreate cuts from the original seed; keep the saved rigid groups and their stacking order. */
export function restoreJigsawPuzzle(saved: JigsawSaveData): Puzzle {
  const puzzle = createPuzzle(saved.rows, saved.cols, saved.image.width / saved.image.height, saved.allowRotation, saved.seed, saved.cutStyle ?? 'classic', saved.glassPattern ?? 'voronoi', saved.sphere);
  puzzle.groups = structuredClone(saved.groups); puzzle.moves = saved.moves;
  return puzzle;
}
