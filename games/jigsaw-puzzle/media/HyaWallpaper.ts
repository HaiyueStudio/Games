import { Camera2D, Entity, Scene, Transform2D, type HaiyueEngine } from '@haiyue/engine';
import { RttEngine } from '@haiyue/engine/rtt';
import { Particle2DRenderSystem, Particle2DSystem } from '@haiyue/engine/systems';
import type { ParsedAnimation } from '@haiyue/animation-spec';
import { Animation2DComponent, Animation2DRenderSystem, Animation2DSystem, Animation2DExtensionRegistry, AnimationAudioResources, HyaImageEffectsSystem } from '@haiyue/extensions/animation';
import { HYA_INTERMEDIATE_BYTE_LIMIT, planHyaRendering, shaderPlaybackLimit } from './hyaAdmission';
import { puzzleShader, SHADER_EFFECT } from './hyaShader';
import { PuzzleShaderPass } from './PuzzleShaderPass';

const LOAD_TIMEOUT_MS = 15000;

/** One Engine-owned offscreen scene shared by every puzzle piece; no per-frame GPU readback. */
export class HyaWallpaper {
  private readonly target: RttEngine;
  private readonly scene: Scene;
  private readonly animation: Animation2DComponent;
  private readonly audio = new AnimationAudioResources();
  private readonly effects: HyaImageEffectsSystem[] = [];
  private readonly shader?: PuzzleShaderPass;
  private readonly continuous: boolean;
  private readonly frameInterval: number;
  private playing = false;
  private elapsed = 0;
  private pending = 0;
  private cadence = 0;
  private frames = 0;
  private lastWall = 0;
  private disposed = false;
  get texture(): GPUTexture { return this.target.colorTexture; }
  get revision(): number { return this.frames; }
  private constructor(engine: HaiyueEngine, document: ParsedAnimation) {
    const shader = puzzleShader(document);
    this.continuous = !!shader && 'continuousShader' in document && document.continuousShader === true;
    const limit = engine.device.limits.maxTextureDimension2D;
    this.frameInterval = 1000 / (shader ? Math.min(60, document.frameRate ?? 30) : 30);
    const { width, height, staticContent, intermediateBytes } = planHyaRendering(document, shader ? shaderPlaybackLimit(shader, limit) : limit);
    // Native 2D and imported effects operate on encoded color. Encode exactly once at presentation.
    this.target = new RttEngine(engine, width, height, { r: 0, g: 0, b: 0, a: 1 }, 'Jigsaw HYA', undefined, 'rgba8unorm');
    const camera = new Entity('HYA wallpaper camera').addComponent(new Camera2D({ width, height, designWidth: document.canvas.width, designHeight: document.canvas.height, viewportMode: 'fit' }));
    this.scene = new Scene(this.target, { camera: { type: '2d', entity: camera }, render3D: false, render2D: false, gui: false, pipelineLabel: 'Jigsaw HYA render' });
    const extensions = new Animation2DExtensionRegistry(); HyaImageEffectsSystem.register(extensions);
    if (shader) {
      const pass = this.shader = new PuzzleShaderPass(engine.device, this.texture, shader, document.resources, HYA_INTERMEDIATE_BYTE_LIMIT - intermediateBytes);
      extensions.register({ id: SHADER_EFFECT, create: () => ({ apply: time => pass.apply(this.continuous ? this.elapsed / 1000 : time) }) });
    }
    this.animation = new Animation2DComponent(document, { autoplay: false, loop: true, runtimeExtensions: extensions });
    this.scene.addSystem(new Animation2DSystem({ priority: -10, audioResources: this.audio, ...(engine.assetManager ? { assetManager: engine.assetManager } : {}) }), false);
    this.scene.add(new Entity('HYA source').addComponent(new Transform2D()).addComponent(this.animation));
    // An independent Image pass owns the whole target. A 2D clear would erase it.
    if (shader) return;
    this.scene.addSystem(new Particle2DSystem({ priority: -9 }), false);
    this.scene.addSystem(new Animation2DRenderSystem(this.target, camera, { loadOp: 'clear' }));
    this.scene.addSystem(new Particle2DRenderSystem(this.target, camera, { loadOp: 'load', priority: 10 }));
    for (const stage of ['content', 'composition'] as const) {
      const staticInput = stage === 'content' && staticContent;
      const effect = new HyaImageEffectsSystem(this.target, this.animation, { stage, staticInput, target: () => this.texture, ...(engine.assetManager ? { assetManager: engine.assetManager } : {}) });
      this.effects.push(effect); this.scene.addSystem(effect);
    }
  }
  static async load(engine: HaiyueEngine, document: ParsedAnimation, signal: AbortSignal): Promise<HyaWallpaper> {
    if (signal.aborted) throw new DOMException('HYA 加载已取消', 'AbortError');
    const owner = new HyaWallpaper(engine, document);
    const until = performance.now() + LOAD_TIMEOUT_MS;
    let cancel!: () => void, timer!: ReturnType<typeof setTimeout>;
    const interrupted = new Promise<never>((_, reject) => {
      cancel = () => reject(new DOMException('HYA 加载已取消', 'AbortError'));
      signal.addEventListener('abort', cancel, { once: true });
      timer = setTimeout(() => reject(new Error('HYA 读取超时')), LOAD_TIMEOUT_MS);
    });
    try {
      const ready = Promise.all([owner.shader?.ready, ...owner.effects.map(effect => effect.ready)]);
      await Promise.race([ready, interrupted]);
      signal.throwIfAborted();
      owner.animation.seek(0);
      for (;;) {
        signal.throwIfAborted();
        if (performance.now() > until) throw new Error('HYA 读取超时');
        owner.scene.update(0, 0);
        const stats = owner.animation.runtimeStats;
        if (stats.failedResourceCount || stats.unsupportedComponentCount) throw new Error('HYA 资源无法读取');
        if (!stats.pendingResourceCount) { for (const effect of owner.effects) effect.invalidate(); owner.scene.update(0, 0); owner.frames++; return owner; }
        await new Promise(resolve => setTimeout(resolve, 16));
      }
    } catch (error) { owner.destroy(); throw error; }
    finally { clearTimeout(timer); signal.removeEventListener('abort', cancel); }
  }
  setPointer(point: { x: number; y: number }, down: boolean): void { this.shader?.pointer(point, down); }
  update(delta: number, playing: boolean): void {
    const now = performance.now();
    this.setPlaying(playing);
    if (this.disposed || !playing) { this.pending = this.cadence = 0; return; }
    const elapsed = Number.isFinite(delta) ? Math.max(0, now - this.lastWall) : 0; this.lastWall = now;
    this.pending += elapsed; this.cadence += elapsed;
    // Allow a little RAF jitter without missing a whole refresh. Carry the difference forward.
    const interval = this.frameInterval;
    if (this.cadence + 1 < interval) return;
    this.cadence -= Math.floor((this.cadence + 1) / interval) * interval;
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
      const ratio = maxDimension / Math.max(width, height), poster = document.createElement('canvas');
      poster.width = Math.max(1, Math.round(width * ratio)); poster.height = Math.max(1, Math.round(height * ratio));
      const context = poster.getContext('2d')!; context.imageSmoothingQuality = 'high'; context.drawImage(canvas, 0, 0, poster.width, poster.height); return poster;
    } finally { buffer.destroy(); }
  }
  snapshot() { return { disposed: this.disposed, frames: this.frames, width: this.texture.width, height: this.texture.height, time: this.continuous ? this.elapsed / 1000 : this.animation.currentTime, continuous: this.continuous, ...this.animation.runtimeStats, effects: this.effects.map(effect => effect.stats), audio: this.audio.stats }; }
  destroy(): void { if (this.disposed) return; this.disposed = true; this.scene.destroy(); this.shader?.destroy(); this.audio.dispose(); this.target.destroy(); }
}
