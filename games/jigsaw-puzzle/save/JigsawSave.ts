import { GameSaveService, type GameSaveBackend } from '@haiyue/engine/save';
import { SingleSlotGameSave, type AutoSaveStatus } from '../../save/SingleSlotGameSave';
import { isSavedHya, isSavedVideo, type SavedHya, type SavedVideo } from '../media/settings';
import { isJigsawProgressData, isJigsawSaveData, type JigsawProgressData, type JigsawSaveData, type JigsawSavedImage } from './saveState';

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
  private readonly progress: SingleSlotGameSave<Stored>;
  private readonly media: GameSaveService<Media>;
  private cached: { id: string; data: Media } | undefined;
  private blocked: unknown;
  private tail: Promise<void> = Promise.resolve();
  private revision = 0;
  private mediaWrites = 0;
  private progressWrites = 0;
  private readonly options: { backend: GameSaveBackend; onStatus?: (status: AutoSaveStatus) => void };
  constructor(options: { backend: GameSaveBackend; onStatus?: (status: AutoSaveStatus) => void }) {
    this.options = options;
    this.progress = new SingleSlotGameSave({ gameId: 'jigsaw-puzzle', name: '星拼图进度', backend: options.backend, validateData: (v): v is Stored => isJigsawProgressData(v) || isJigsawSaveData(v) });
    this.media = new GameSaveService<Media>({ gameId: 'jigsaw-puzzle-media', dataVersion: 1, maxSlots: 2, backend: options.backend, validateData: isMedia });
  }
  async load(): Promise<JigsawSaveData | null> {
    await this.flush();
    try {
      const stored = await this.progress.load(); let result: JigsawSaveData | null = stored as JigsawSaveData | null;
      if (stored && isJigsawProgressData(stored)) {
        const saved = await this.media.load(stored.mediaId);
        if (!saved || saved.data.image.width !== stored.image.width || saved.data.image.height !== stored.image.height) throw new Error('拼图素材存档缺失或尺寸不匹配');
        this.cached = { id: stored.mediaId, data: saved.data };
        const { storage: _storage, mediaId: _id, ...state } = stored;
        result = { ...state, ...saved.data };
      }
      this.blocked = undefined; this.options.onStatus?.(result ? 'saved' : 'idle'); return result;
    } catch (error) { this.blocked = error; this.options.onStatus?.('error'); throw error; }
  }
  save(data: JigsawSaveData): void { void this.saveNow(data).catch(() => {}); }
  saveNow(data: JigsawSaveData): Promise<void> {
    if (this.blocked) return Promise.reject(this.blocked);
    const revision = ++this.revision; this.options.onStatus?.('saving');
    const job = this.tail.then(() => this.write(data)).then(() => { if (revision === this.revision) this.options.onStatus?.('saved'); });
    this.tail = job.catch(error => { if (revision === this.revision) this.options.onStatus?.('error'); console.warn('[jigsaw save]', error); });
    return job;
  }
  private async write(data: JigsawSaveData): Promise<void> {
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
      await this.progress.saveNow({ ...state, storage: 'jigsaw-progress@2', mediaId: id, image: { width: image.width, height: image.height } }); this.progressWrites++;
    } catch (error) { if (!same) await this.media.delete(id).catch(() => {}); throw error; }
    this.cached = { id, data: media };
    if (!same && cached) await this.media.delete(cached.id);
  }
  async clear(): Promise<void> { await this.flush(); await this.progress.clear(); for (const slot of await this.media.list()) await this.media.delete(slot.saveId); this.cached = undefined; this.blocked = undefined; }
  async flush(): Promise<void> { await this.tail; }
  snapshot() { return { mediaWrites: this.mediaWrites, progressWrites: this.progressWrites }; }
}
