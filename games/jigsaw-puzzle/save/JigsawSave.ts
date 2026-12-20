import { GameSaveService, type GameSaveBackend, type GameSaveEnvelope } from '@haiyue/engine/save';
import { SINGLE_SLOT_SAVE_ID, type AutoSaveStatus } from '../../save/SingleSlotGameSave';
import { isSavedHya, isSavedVideo, type SavedHya, type SavedVideo } from '../media/settings';
import { isJigsawProgressData, isJigsawSaveData, type JigsawProgressData, type JigsawSaveData, type JigsawSavedImage } from './saveState';

const GAME_ID = 'jigsaw-puzzle';
export type JigsawSaveStatus = AutoSaveStatus | 'conflict';
class SaveConflict extends Error {}

// The engine revision also covers moves on the same image. The checksum distinguishes
// a deleted and re-created slot that happens to have the same revision.
function version(slot: GameSaveEnvelope | null): string | null {
  if (!slot) return null;
  const mediaId = (slot.data as Partial<JigsawProgressData> | null)?.mediaId;
  return JSON.stringify([slot.revision, slot.integrity?.checksum, slot.createdAt, mediaId]);
}

let localQueue = Promise.resolve();
async function exclusive<T>(operation: () => Promise<T>): Promise<T> {
  if (globalThis.navigator?.locks) return await navigator.locks.request('haiyue:jigsaw-puzzle:autosave', operation);
  const job = localQueue.then(operation);
  localQueue = job.then(() => {}, () => {});
  return job;
}

interface Media { image: JigsawSavedImage; video?: SavedVideo; animation?: SavedHya }
type Stored = JigsawSaveData | JigsawProgressData;
function isMedia(value: unknown): value is Media {
  if (!value || typeof value !== 'object') return false;
  const m = value as Media, image = m.image;
  return !!image && Number.isInteger(image.width) && Number.isInteger(image.height) && image.width > 0 && image.width <= 1400 && image.height > 0 && image.height <= 1400
    && typeof image.dataUrl === 'string' && image.dataUrl.startsWith('data:image/png;base64,') && image.dataUrl.length > 22 && image.dataUrl.length <= 12 * 1024 * 1024
    && (m.video === undefined || isSavedVideo(m.video)) && (m.animation === undefined || isSavedHya(m.animation) && m.video === undefined);
}
/** Engine envelopes retain immutable media once; frequent moves write only small progress references. */
export class JigsawSave {
  private readonly progress: GameSaveService<Stored>;
  private observed: string | null = null;
  private readonly media: GameSaveService<Media>;
  private cached: { id: string; data: Media } | undefined;
  private blocked: unknown;
  private tail: Promise<void> = Promise.resolve();
  private revision = 0;
  private mediaWrites = 0;
  private progressWrites = 0;
  private readonly options: { backend: GameSaveBackend; onStatus?: (status: JigsawSaveStatus) => void };
  constructor(options: { backend: GameSaveBackend; onStatus?: (status: JigsawSaveStatus) => void }) {
    this.options = options;
    this.progress = new GameSaveService<Stored>({ gameId: GAME_ID, dataVersion: 1, maxSlots: 1, backend: options.backend, validateData: (v): v is Stored => isJigsawProgressData(v) || isJigsawSaveData(v) });
    this.media = new GameSaveService<Media>({ gameId: 'jigsaw-puzzle-media', dataVersion: 1, maxSlots: 2, backend: options.backend, validateData: isMedia });
  }
  load(): Promise<JigsawSaveData | null> {
    return exclusive(() => this.read());
  }
  private async read(): Promise<JigsawSaveData | null> {
    try {
      const envelope = await this.progress.load(SINGLE_SLOT_SAVE_ID);
      this.observed = version(envelope);
      this.cached = undefined;
      const stored = envelope?.data;
      let result = (stored ?? null) as JigsawSaveData | null;
      if (stored && isJigsawProgressData(stored)) {
        const saved = await this.media.load(stored.mediaId);
        if (!saved || saved.data.image.width !== stored.image.width || saved.data.image.height !== stored.image.height) throw new Error('拼图素材存档缺失或尺寸不匹配');
        this.cached = { id: stored.mediaId, data: saved.data };
        const { storage: _storage, mediaId: _id, ...state } = stored;
        result = { ...state, ...saved.data };
      }
      this.blocked = undefined; this.options.onStatus?.(result ? 'saved' : 'idle'); return result;
    } catch (error) {
      // An explicit reset may clear this exact unreadable revision, never a newer save.
      this.blocked = error; this.options.onStatus?.('error');
      this.observed = await this.currentVersion().catch(() => 'unreadable');
      throw error;
    }
  }
  private async currentVersion() {
    return version(await this.options.backend.read(GAME_ID, SINGLE_SLOT_SAVE_ID));
  }
  private async checkVersion() {
    // A realm-local queue can protect a memory backend, never a shared IndexedDB slot.
    if (this.options.backend.capabilities.persistent && !globalThis.navigator?.locks)
      throw new Error('浏览器无法锁定跨页面存档');
    if (await this.currentVersion() !== this.observed) {
      this.blocked = new SaveConflict('拼图存档已在其他页面更新');
      throw this.blocked;
    }
  }
  save(data: JigsawSaveData): void { void this.saveNow(data).catch(() => {}); }
  saveNow(data: JigsawSaveData): Promise<void> {
    if (this.blocked) return Promise.reject(this.blocked);
    const revision = ++this.revision; this.options.onStatus?.('saving');
    const job = exclusive(() => this.write(data)).then(() => { if (revision === this.revision) this.options.onStatus?.('saved'); });
    this.tail = job.catch(error => { if (revision === this.revision) this.options.onStatus?.(error instanceof SaveConflict ? 'conflict' : 'error'); console.warn('[jigsaw save]', error); });
    return job;
  }
  private async write(data: JigsawSaveData): Promise<void> {
    if (this.blocked) throw this.blocked;
    await this.checkVersion();
    const cached = this.cached;
    const same = cached && cached.data.image.width === data.image.width && cached.data.image.height === data.image.height && cached.data.image.dataUrl === data.image.dataUrl && cached.data.video?.dataUrl === data.video?.dataUrl && cached.data.animation?.dataUrl === data.animation?.dataUrl;
    const id = same ? cached.id : crypto.randomUUID();
    const media: Media = { image: data.image, ...(data.video ? { video: data.video } : {}), ...(data.animation ? { animation: data.animation } : {}) };
    if (!same) {
      // Only an explicit new material scans media slots; ordinary moves never load/hash old media.
      for (const slot of await this.media.list()) if (slot.saveId !== cached?.id) await this.media.delete(slot.saveId);
      await this.media.save({ saveId: id, name: '星拼图素材', data: media }); this.mediaWrites++;
    }
    const { image, video: _video, animation: _animation, ...state } = data;
    try {
      const committed = await this.progress.save({ saveId: SINGLE_SLOT_SAVE_ID, name: '星拼图进度', kind: 'autosave',
        data: { ...state, storage: 'jigsaw-progress@2', mediaId: id, image: { width: image.width, height: image.height } } });
      this.observed = version(committed); this.progressWrites++;
    } catch (error) { if (!same) await this.media.delete(id).catch(() => {}); throw error; }
    this.cached = { id, data: media };
    // Failure to reclaim the previous slot must not report an already committed save as failed.
    if (!same && cached) await this.media.delete(cached.id).catch(error => console.warn('[jigsaw media cleanup]', error));
  }
  clear(): Promise<void> {
    return exclusive(async () => {
      await this.checkVersion();
      await this.progress.delete(SINGLE_SLOT_SAVE_ID);
      this.observed = null; this.cached = undefined; this.blocked = undefined;
      for (const slot of await this.media.list()) await this.media.delete(slot.saveId);
    });
  }
  async flush(): Promise<void> { await this.tail; }
  snapshot() { return { mediaWrites: this.mediaWrites, progressWrites: this.progressWrites }; }
}
