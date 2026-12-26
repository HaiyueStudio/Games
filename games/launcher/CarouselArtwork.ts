import type { GuiImage } from '@haiyue/engine/gui';
import { CARD_TEXTURE_HEIGHT, CARD_TEXTURE_WIDTH } from './cardTextures';
import type { PaintRequest, PaintResult } from './cardPainter.worker';

interface Card { id: string; url: string; node: GuiImage; visible: boolean }
interface Source { id: number; abort: AbortController; state: 'queued' | 'loading' | 'ready' | 'error'; preview?: ImageData; pixels?: ImageData }
interface Slot { texture: GPUTexture; card: Card | null; uploaded: string }
const CONCURRENCY = 2;

/** The lobby's visible artwork window owns borrowed GUI textures, never one texture per game. */
export class CarouselArtwork {
  private device: GPUDevice | null = null;
  private readonly sources = new Map<string, Source>();
  private readonly slots: Slot[] = [];
  private readonly painter = new Worker(new URL('./core/card-painter.js', import.meta.url), { type: 'module' });
  private painterFailed = false;
  private priority: string[] = [];
  private disposed = false;
  private capacity = 0;
  private requests = 0;
  private cancelled = 0;
  private uploads = 0;
  private allocations = 0;
  private retired = 0;
  private dirty = true;
  get needsSync(): boolean { return this.dirty; }
  constructor(private readonly ready: (url: string, image: ImageData) => void) {
    this.painter.onerror = () => {
      this.painterFailed = true;
      for (const source of this.sources.values()) if (source.state === 'queued' || source.state === 'loading') {
        source.abort.abort(); source.state = 'error';
      }
    };
    this.painter.onmessage = ({ data }: MessageEvent<PaintResult>) => {
      for (const [url, source] of this.sources) if (source.id === data.id) {
        if (data.pixels && data.width && data.preview) {
          source.pixels = new ImageData(data.pixels, data.width);
          source.preview = new ImageData(data.preview, CARD_TEXTURE_WIDTH * 2);
          this.ready(url, source.pixels);
        }
        this.finish(source);
        break;
      }
    };
  }
  initialize(device: GPUDevice): void { this.device = device; }
  get(url: string): ImageData | null { return this.sources.get(url)?.pixels ?? null; }
  sync(cards: Card[], capacity: number, wallpaper: readonly string[], requested: string): void {
    if (this.disposed) return;
    this.dirty = false;
    this.capacity = capacity;
    const wanted = new Map(cards.map(card => [card.id, card]));
    for (const slot of this.slots) {
      if (slot.card && (!wanted.has(slot.card.id) || wanted.get(slot.card.id)!.url !== slot.card.url)) {
        slot.card.node.setSource(null); slot.card = null; slot.uploaded = '';
      }
    }
    while (this.slots.length > capacity) {
      const index = this.slots.findIndex(slot => !slot.card);
      const slot = this.slots.splice(index < 0 ? this.slots.length - 1 : index, 1)[0]!;
      slot.card?.node.setSource(null); this.retire(slot.texture);
    }
    let uploaded = false;
    if (this.device) for (const card of cards) {
      let slot = this.slots.find(slot => slot.card?.id === card.id);
      if (!slot) {
        slot = this.slots.find(slot => !slot.card);
        if (!slot && this.slots.length < capacity) {
          slot = { texture: this.device.createTexture({ label: 'Game OS card preview slot', size: [CARD_TEXTURE_WIDTH * 2, CARD_TEXTURE_HEIGHT * 2], format: 'rgba8unorm',
            usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST }), card: null, uploaded: '' };
          this.slots.push(slot); this.allocations++;
        }
        if (!slot) continue;
      }
      slot.card = card;
      const pixels = this.sources.get(card.url)?.preview;
      if (pixels && slot.uploaded !== card.url) {
        // Spread bursts of completed decodes across frames, visible covers first.
        if (uploaded) { this.dirty = true; continue; }
        this.device.queue.writeTexture({ texture: slot.texture }, pixels.data.buffer, { bytesPerRow: pixels.width * 4 }, [pixels.width, pixels.height]);
        uploaded = true;
        slot.uploaded = card.url; this.uploads++;
        card.node.setSource(slot.texture);
      }
    }
    // Wallpaper and on-screen cards precede the single-card overscan. No catalogue-wide decoded cache.
    this.priority = [...new Set([requested, ...cards.filter(card => card.visible).map(card => card.url), ...cards.map(card => card.url), ...wallpaper].filter(Boolean))];
    const needed = new Set(this.priority);
    for (const [url, source] of this.sources) if (!needed.has(url)) {
      this.release(source); this.sources.delete(url);
    }
    for (const url of this.priority) if (!this.sources.has(url)) {
      this.sources.set(url, { id: 0, abort: new AbortController(), state: this.painterFailed ? 'error' : 'queued' });
    }
    this.pump();
  }
  private pump(): void {
    let active = [...this.sources.values()].filter(source => source.state === 'loading').length;
    for (const url of this.priority) {
      if (active >= CONCURRENCY) break;
      const source = this.sources.get(url);
      if (source?.state !== 'queued') continue;
      source.state = 'loading'; active++; source.id = ++this.requests;
      void this.load(url, source);
    }
  }
  private async load(url: string, source: Source): Promise<void> {
    try {
      const response = await fetch(url, { signal: source.abort.signal });
      if (!response.ok) throw new Error(`Artwork HTTP ${response.status}`);
      const blob = await response.blob();
      if (this.sources.get(url) !== source) return;
      // SVG decoding requires an image element in browsers without worker SVG support.
      if (blob.type.startsWith('image/svg+xml')) {
        const image = new Image(); image.src = URL.createObjectURL(blob);
        try {
          await image.decode();
          const bitmap = await createImageBitmap(image);
          if (this.sources.get(url) !== source) { bitmap.close(); return; }
          this.painter.postMessage({ id: source.id, source: bitmap } satisfies PaintRequest, [bitmap]);
        } finally { URL.revokeObjectURL(image.src); }
      } else this.painter.postMessage({ id: source.id, source: blob } satisfies PaintRequest);
    } catch {
      if (this.sources.get(url) === source) this.finish(source);
    }
  }
  private finish(source: Source): void {
    source.state = source.preview ? 'ready' : 'error';
    this.dirty = true; this.pump();
  }
  private release(source: Source): void {
    if (source.state === 'loading') this.cancelled++;
    source.abort.abort();
  }
  private retire(texture: GPUTexture): void {
    this.retired++;
    const release = () => { texture.destroy(); this.retired--; };
    void this.device!.queue.onSubmittedWorkDone().then(release, release);
  }
  snapshot() {
    return { capacity: this.capacity, slots: this.slots.length, allocations: this.allocations, retired: this.retired, uploads: this.uploads, requests: this.requests, cancelled: this.cancelled,
      sourceCount: this.sources.size, pending: [...this.sources.values()].filter(source => source.state === 'queued' || source.state === 'loading').length,
      inFlight: [...this.sources.values()].filter(source => source.state === 'loading').length,
      failed: [...this.sources].filter(([, source]) => source.state === 'error').map(([url]) => url),
      cards: this.slots.filter(slot => slot.card).map(slot => ({ id: slot.card!.id, url: slot.card!.url, ready: !!slot.uploaded, visible: slot.card!.visible })) };
  }
  destroy(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.painter.terminate();
    for (const slot of this.slots) { slot.card?.node.setSource(null); this.retire(slot.texture); }
    this.slots.length = 0;
    for (const source of this.sources.values()) this.release(source);
    this.sources.clear(); this.priority = [];
  }
}
