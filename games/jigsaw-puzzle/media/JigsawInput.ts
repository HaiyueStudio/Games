import { isGroupPlaced, isPuzzleComplete, pieceCenter, puzzleProgress, type Point, type Puzzle } from '../rules/model';
import { targetPosition, trayPosition } from '../rules/sphere';
import { buildJigsawMap, MAP_SIZE, STATE_ROWS } from './jigsawMap';

const keyCodes: Readonly<Record<string, number>> = {
  ArrowLeft: 37, ArrowUp: 38, ArrowRight: 39, ArrowDown: 40, Space: 32, Enter: 13,
  KeyA: 65, KeyD: 68, KeyE: 69, KeyF: 70, KeyQ: 81, KeyR: 82, KeyS: 83, KeyW: 87, KeyX: 88, KeyZ: 90,
};
export const events = { pick: 1, drop: 2, rotate: 3, snap: 4, complete: 5, cancel: 6, arrange: 7, orbit: 8, enter: 9, leave: 10 } as const;
const EVENT_LIMIT = 32, KEY_ROW = 13 * MAP_SIZE, EVENT_ROW = 14 * MAP_SIZE;

export function previewPoint(point: Point, rect: Point & { width: number; height: number }, aspect: number): Point | undefined {
  const width = Math.min(rect.width, rect.height * aspect), height = width / aspect;
  if (!(width > 0 && height > 0)) return;
  const x = (point.x - rect.x - (rect.width - width) / 2) / width;
  const y = (point.y - rect.y - (rect.height - height) / 2) / height;
  return x >= 0 && x <= 1 && y >= 0 && y <= 1 ? { x, y } : undefined;
}

/** Jigsaw input v1. Numeric texels carry little-endian f32 bits in RGBA8.
 * The host writes this once before the first pass, never per piece or per pass. */
export class JigsawInput {
  private readonly data = new Float32Array(MAP_SIZE * STATE_ROWS);
  private readonly bytes = new Uint8Array(this.data.buffer);
  private readonly keys = new Uint8Array(256);
  private puzzle?: Puzzle;
  private dirty = false;
  private sequence = 0;
  private pendingPress = false;
  private pressed = false;
  private count = 0;
  private head = 0;
  private dropped = 0;
  private readonly device: GPUDevice;
  readonly texture: GPUTexture;
  constructor(device: GPUDevice, texture: GPUTexture) {
    this.device = device; this.texture = texture;
  }

  attach(puzzle: Puzzle): void {
    const map = buildJigsawMap(puzzle);
    this.device.queue.writeTexture({ texture: this.texture, origin: [0, STATE_ROWS] }, map,
      { bytesPerRow: MAP_SIZE * 4 }, [MAP_SIZE, map.byteLength / (MAP_SIZE * 4)]);
    this.puzzle = puzzle;
    this.keys.fill(0); this.data.fill(0);
    this.sequence = this.count = this.head = this.dropped = 0;
    this.data[0] = 1; this.data[2] = puzzle.pieces.length;
    this.data[3] = puzzle.sphere ? 2 : puzzle.cutStyle === 'glass' ? 1 : 0;
    this.data[6] = this.data[7] = this.data[8] = this.data[9] = -1;
    this.dirty = true;
  }

  private put(index: number, value: number) {
    const f = Math.fround(value);
    if (this.data[index] !== f) { this.data[index] = f; this.dirty = true; }
  }
  event(kind: keyof typeof events, id = -1, value = 0): void {
    if (this.count === EVENT_LIMIT) { this.head = (this.head + 1) % EVENT_LIMIT; this.dropped++; }
    else this.count++;
    const index = EVENT_ROW + ((this.head + this.count - 1) % EVENT_LIMIT) * 4;
    this.sequence = (this.sequence + 1) & 0xffffff;
    this.data.set([events[kind], id, value, this.sequence], index);
    this.dirty = true;
  }
  key(code: string, down: boolean): boolean {
    const key = keyCodes[code];
    if (typeof key !== 'number') return false;
    const old = this.keys[key]!;
    if (down && !(old & 1)) this.keys[key] = (old ^ 4) | 3;
    if (!down) this.keys[key] = old & ~1;
    return true;
  }
  pointer(p: Point | undefined, pressed: boolean): void {
    this.pressed = pressed;
    if (!pressed && this.pendingPress) return;
    this.pendingPress = pressed;
    this.put(8, p?.x ?? -1); this.put(9, p ? 1 - p.y : -1); this.put(10, +pressed);
  }
  clearInput(): void { this.keys.fill(0); this.pendingPress = false; this.pointer(undefined, false); }

  /** Current XY are in normalized board space, including off-board tray positions. */
  sync(selected: number, dragged: number, portrait: boolean, lifted?: Point, interactive = false): void {
    const p = this.puzzle;
    if (!p) return;
    this.put(6, selected); this.put(7, dragged); this.put(11, +interactive);
    this.put(1, puzzleProgress(p)); this.put(4, p.moves); this.put(5, +isPuzzleComplete(p));
    this.put(12, p.sphere?.yaw ?? 0); this.put(13, p.sphere?.pitch ?? 0);
    for (const g of p.groups) {
      const placed = isGroupPlaced(g);
      for (const id of g.pieces) {
        const piece = p.pieces[id]!, normal = piece.face?.normal;
        const center = p.sphere ? targetPosition(piece.face!, p.sphere) : piece.center;
        const current = p.sphere ? id === dragged && lifted ? lifted : placed ? center : trayPosition(g, portrait) : pieceCenter(piece, g);
        this.put(MAP_SIZE + id, g.id);
        this.put(2 * MAP_SIZE + id, +placed);
        this.put(3 * MAP_SIZE + id, g.pieces.length);
        this.put(4 * MAP_SIZE + id, g.angle);
        this.put(5 * MAP_SIZE + id, .5 + current.x / p.width);
        this.put(6 * MAP_SIZE + id, .5 - current.y / p.height);
        this.put(7 * MAP_SIZE + id, normal ? .5 + Math.atan2(normal.x, normal.z) / (2 * Math.PI) : .5 + center.x / p.width);
        this.put(8 * MAP_SIZE + id, normal ? .5 - Math.asin(normal.y) / Math.PI : .5 - center.y / p.height);
        this.put(9 * MAP_SIZE + id, g.order);
        this.put(10 * MAP_SIZE + id, .5 + center.x / p.width);
        this.put(11 * MAP_SIZE + id, .5 - center.y / p.height);
        this.put(12 * MAP_SIZE + id, 'z' in center ? Number(center.z) : 1);
      }
    }
  }

  flush(): void {
    if (!this.puzzle) return;
    this.put(14, this.count); this.put(15, this.head); this.put(16, this.dropped); this.put(17, this.sequence);
    for (let i = 0; i < this.keys.length; i++) {
      this.put(KEY_ROW + i, this.keys[i]!);
      this.keys[i] = this.keys[i]! & ~2;
    }
    this.pendingPress = false;
    if (!this.dirty) return;
    this.device.queue.writeTexture({ texture: this.texture }, this.bytes, { bytesPerRow: MAP_SIZE * 4 }, [MAP_SIZE, STATE_ROWS]);
    this.dirty = false; this.count = this.head = this.dropped = 0;
    if (!this.pressed) this.put(10, 0);
  }
}
