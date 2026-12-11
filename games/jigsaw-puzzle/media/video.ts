import { isSavedVideo, type SavedVideo } from './settings';

export async function readVideo(file: File): Promise<SavedVideo> {
  if (file.size > 32 * 1024 * 1024) throw new Error('请选择小于 32 MB 的视频');
  const dataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader(); reader.onload = () => resolve(String(reader.result)); reader.onerror = () => reject(new Error('视频无法读取')); reader.readAsDataURL(file);
  });
  const data = { dataUrl };
  if (!isSavedVideo(data)) throw new Error('请选择 MP4、WebM 或 Ogg 视频');
  return data;
}

/** One decoder per puzzle, with a bounded load and explicit teardown on replacement. */
export class PuzzleVideo {
  readonly element = document.createElement('video');
  private readonly url: string;
  private readonly lifetime = new AbortController();
  private destroyed = false;
  private constructor(blob: Blob) {
    this.url = URL.createObjectURL(blob);
    Object.assign(this.element, { muted: true, loop: true, playsInline: true, preload: 'auto', src: this.url });
  }
  static async load(data: SavedVideo): Promise<PuzzleVideo> {
    const response = await fetch(data.dataUrl), player = new PuzzleVideo(await response.blob());
    try {
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => finish(new Error('视频读取超时')), 15000);
        const finish = (error?: Error) => { clearTimeout(timer); player.lifetime.abort(); if (error) reject(error); else resolve(); };
        player.element.addEventListener('loadeddata', () => finish(), { once: true, signal: player.lifetime.signal });
        player.element.addEventListener('error', () => finish(new Error('视频无法读取，请检查编码格式')), { once: true, signal: player.lifetime.signal });
        player.element.load();
      });
      if (!player.element.videoWidth || !player.element.videoHeight) throw new Error('视频无法读取');
      return player;
    } catch (error) { player.destroy(); throw error; }
  }
  poster(): HTMLCanvasElement {
    const video = this.element, scale = Math.min(1, 1400 / Math.max(video.videoWidth, video.videoHeight));
    const canvas = document.createElement('canvas'); canvas.width = Math.max(1, Math.round(video.videoWidth * scale)); canvas.height = Math.max(1, Math.round(video.videoHeight * scale));
    canvas.getContext('2d')!.drawImage(video, 0, 0, canvas.width, canvas.height); return canvas;
  }
  setPlaying(playing: boolean): void {
    if (this.destroyed) return;
    if (playing && this.element.paused) void this.element.play().catch(() => {});
    if (!playing && !this.element.paused) this.element.pause();
  }
  destroy(): void {
    if (this.destroyed) return; this.destroyed = true;
    this.lifetime.abort(); this.element.pause(); this.element.removeAttribute('src'); this.element.load(); URL.revokeObjectURL(this.url);
  }
}
