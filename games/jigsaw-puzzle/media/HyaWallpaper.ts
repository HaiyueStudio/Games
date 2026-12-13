import { Camera2D, Entity, Scene, Transform2D, type HaiyueEngine } from '@haiyue/engine';
import { RttEngine } from '@haiyue/engine/rtt';
import { Particle2DRenderSystem, Particle2DSystem } from '@haiyue/engine/systems';
import { HYA_IMAGE_EFFECTS_EXTENSION_ID } from '@haiyue/animation-spec';
import { Animation2DComponent, Animation2DRenderSystem, Animation2DSystem, Animation2DExtensionRegistry, AnimationAudioResources, HyaImageEffectsSystem } from '@haiyue/extensions/animation';
import { readHyaWallpaper } from './hyaSource';
import type { SavedHya } from './settings';

/** One Engine-owned offscreen scene shared by every puzzle piece; no per-frame GPU readback. */
export class HyaWallpaper {
  private readonly target: RttEngine;
  private readonly scene: Scene;
  private readonly animation: Animation2DComponent;
  private readonly audio = new AnimationAudioResources();
  private readonly effects: HyaImageEffectsSystem[] = [];
  private playing = false;
  private elapsed = 0;
  private pending = 0;
  private cadence = 0;
  private frames = 0;
  private lastWall = 0;
  private disposed = false;
  get texture(): GPUTexture { return this.target.colorTexture; }
  get revision(): number { return this.frames; }
  private constructor(engine: HaiyueEngine, source: SavedHya) {
    const document = readHyaWallpaper(source), limit = Math.min(4096, engine.device.limits.maxTextureDimension2D);
    const ratio = Math.min(1, limit / Math.max(document.canvas.width, document.canvas.height));
    const width = Math.max(1, Math.round(document.canvas.width * ratio)), height = Math.max(1, Math.round(document.canvas.height * ratio));
    // Native 2D and imported effects operate on encoded color. Encode exactly once at presentation.
    this.target = new RttEngine(engine, width, height, { r: 0, g: 0, b: 0, a: 1 }, 'Jigsaw HYA', undefined, 'rgba8unorm');
    const camera = new Entity('HYA wallpaper camera').addComponent(new Camera2D({ width, height, designWidth: document.canvas.width, designHeight: document.canvas.height, viewportMode: 'fit' }));
    this.scene = new Scene(this.target, { camera: { type: '2d', entity: camera }, render3D: false, render2D: false, gui: false, pipelineLabel: 'Jigsaw HYA render' });
    const extensions = new Animation2DExtensionRegistry(); HyaImageEffectsSystem.register(extensions);
    this.animation = new Animation2DComponent(document, { autoplay: false, loop: true, runtimeExtensions: extensions });
    this.scene.addSystem(new Animation2DSystem({ priority: -10, audioResources: this.audio, ...(engine.assetManager ? { assetManager: engine.assetManager } : {}) }), false);
    this.scene.addSystem(new Particle2DSystem({ priority: -9 }), false);
    this.scene.addSystem(new Animation2DRenderSystem(this.target, camera, { loadOp: 'clear' }));
    this.scene.addSystem(new Particle2DRenderSystem(this.target, camera, { loadOp: 'load', priority: 10 }));
    for (const stage of ['content', 'composition'] as const) {
      const staticInput = stage === 'content' && document.tracks.length === 0
        && Object.keys(document.extensions).every(id => id === HYA_IMAGE_EFFECTS_EXTENSION_ID)
        && document.nodes.every(node => (node.start ?? 0) === 0 && (node.duration ?? document.duration) >= document.duration
          && (node.components ?? []).every(c => c.type === 'particle2d' || c.type === 'audio' || c.type === 'sprite2d' && !c.uvRectTrack));
      const effect = new HyaImageEffectsSystem(this.target, this.animation, { stage, staticInput, target: () => this.texture, ...(engine.assetManager ? { assetManager: engine.assetManager } : {}) });
      this.effects.push(effect); this.scene.addSystem(effect);
    }
    this.scene.add(new Entity('HYA source').addComponent(new Transform2D()).addComponent(this.animation));
  }
  static async load(engine: HaiyueEngine, source: SavedHya, signal: AbortSignal): Promise<HyaWallpaper> {
    const owner = new HyaWallpaper(engine, source);
    const cancel = () => owner.destroy(); signal.addEventListener('abort', cancel, { once: true });
    try {
      await Promise.all(owner.effects.map(effect => effect.ready));
      owner.animation.seek(0);
      const until = performance.now() + 15000;
      do {
        if (signal.aborted) throw new Error('HYA 加载已取消');
        owner.scene.update(0, 0);
        const stats = owner.animation.runtimeStats;
        if (stats.failedResourceCount || stats.unsupportedComponentCount) throw new Error('HYA 资源无法读取');
        if (!stats.pendingResourceCount) { for (const effect of owner.effects) effect.invalidate(); owner.scene.update(0, 0); owner.frames++; return owner; }
        if (performance.now() > until) throw new Error('HYA 读取超时');
        await new Promise(resolve => setTimeout(resolve, 16));
      } while (true);
    } catch (error) { owner.destroy(); throw error; }
    finally { signal.removeEventListener('abort', cancel); }
  }
  update(delta: number, playing: boolean): void {
    const now = performance.now();
    this.setPlaying(playing);
    if (this.disposed || !playing) { this.pending = this.cadence = 0; return; }
    const elapsed = Number.isFinite(delta) ? Math.max(0, now - this.lastWall) : 0; this.lastWall = now;
    this.pending += elapsed; this.cadence += elapsed;
    // Keep the scheduling remainder: 60 Hz jitter must not turn two frames into a three-frame wait.
    const interval = 1000 / 30;
    if (this.cadence < interval) return;
    this.cadence %= interval;
    this.animation.play(); this.elapsed += this.pending; this.scene.update(this.elapsed, this.pending); this.pending = 0; this.frames++;
  }
  setPlaying(playing: boolean): void {
    if (this.disposed || playing === this.playing) return;
    this.playing = playing;
    this.lastWall = performance.now();
    if (playing) this.animation.play(); else { this.animation.pause(); this.pending = this.cadence = 0; }
    this.scene.update(this.elapsed, 0);
  }
  unlock(): void {
    if (this.disposed) return;
    void this.audio.unlock().catch(() => {});
    if (this.playing) this.scene.update(this.elapsed, 0);
  }
  async poster(texture = this.texture, maxDimension?: number): Promise<HTMLCanvasElement> {
    const width = texture.width, height = texture.height, pitch = Math.ceil(width * 4 / 256) * 256, device = this.target.device;
    const buffer = device.createBuffer({ label: 'Jigsaw HYA import poster', size: pitch * height, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
    try {
      const encoder = device.createCommandEncoder(); encoder.copyTextureToBuffer({ texture }, { buffer, bytesPerRow: pitch }, [width, height]); device.queue.submit([encoder.finish()]);
      await buffer.mapAsync(GPUMapMode.READ); const source = new Uint8Array(buffer.getMappedRange()), pixels = new Uint8ClampedArray(width * height * 4);
      for (let y = 0; y < height; y++) pixels.set(source.subarray(y * pitch, y * pitch + width * 4), y * width * 4);
      const canvas = document.createElement('canvas'); canvas.width = width; canvas.height = height; canvas.getContext('2d')!.putImageData(new ImageData(pixels, width, height), 0, 0);
      if (!maxDimension || Math.max(width, height) <= maxDimension) return canvas;
      const ratio = maxDimension / Math.max(width, height), poster = document.createElement('canvas'); poster.width = Math.round(width * ratio); poster.height = Math.round(height * ratio);
      const context = poster.getContext('2d')!; context.imageSmoothingQuality = 'high'; context.drawImage(canvas, 0, 0, poster.width, poster.height); return poster;
    } finally { buffer.destroy(); }
  }
  snapshot() { return { disposed: this.disposed, frames: this.frames, width: this.texture.width, height: this.texture.height, time: this.animation.currentTime, ...this.animation.runtimeStats, effects: this.effects.map(effect => effect.stats), audio: this.audio.stats }; }
  destroy(): void { if (this.disposed) return; this.disposed = true; this.scene.destroy(); this.audio.dispose(); this.target.destroy(); }
}
