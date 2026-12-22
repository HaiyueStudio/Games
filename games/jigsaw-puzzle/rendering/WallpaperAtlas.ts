import type { HaiyueEngine } from '@haiyue/engine';
import type { Point, Puzzle } from '../rules/model';
import { EFFECTS, type WallpaperSettings } from '../media/settings';
import { createWholeGlassTexture, type PieceTexture } from './images';
import { WALLPAPER_SHADER } from './wallpaperShader';
import type { DeskView } from './JigsawScene';

export interface AtlasRegion { x: number; y: number; width: number; height: number }
/** A single RTT draw updates every piece and the reference view, sharing one media upload. */
export class WallpaperAtlas {
  readonly texture: GPUTexture;
  readonly regions: AtlasRegion[] = [];
  private readonly colorRegions: AtlasRegion[] = [];
  private readonly layoutWidth: number;
  private readonly layoutHeight: number;
  private readonly mask: GPUTexture;
  private readonly media: GPUTexture;
  private readonly ownsMedia: boolean;
  private sourceRevision = -1;
  private readonly desk: GPUTexture | undefined;
  private readonly uniform: GPUBuffer;
  private readonly vertices: GPUBuffer;
  private readonly values = new Float32Array(92 + 146 * 4);
  private pipeline!: GPURenderPipeline;
  private group!: GPUBindGroup;
  private animatedDeskGroup?: GPUBindGroup;
  private animatedDeskActive = false;
  private time = 0;
  private lastFrame = -Infinity;
  private lastVideoTime = -1;
  private frame = 0;
  private destroyed = false;
  private fused = false;
  constructor(private readonly engine: HaiyueEngine, private readonly puzzle: Puzzle, masks: PieceTexture[], image: HTMLCanvasElement, private deskImage: HTMLCanvasElement, animation?: GPUTexture) {
    const preview = document.createElement('canvas'); preview.width = image.width; preview.height = image.height;
    const previewContext = preview.getContext('2d')!; previewContext.fillStyle = '#808080'; previewContext.fillRect(0, 0, preview.width, preview.height);
    const whole = puzzle.cutStyle === 'glass' ? createWholeGlassTexture(puzzle, image) : undefined;
    const sources: Array<PieceTexture | undefined> = [...masks, undefined, ...(whole ? [whole] : [])];
    const canvases = [...masks.map(mask => mask.canvas), preview, ...(whole ? [whole.canvas] : [])];
    const area = canvases.reduce((sum, c) => sum + (c.width + 4) * (c.height + 4), 0);
    const minimumWidth = Math.max(...canvases.map(c => c.width + 4)), maximum = engine.device.limits.maxTextureDimension2D;
    const density = animation ? Math.max(animation.width / image.width, animation.height / image.height) : 1;
    const densityFor = (width: number, height: number) => Math.max(1, Math.min(density, maximum / width, maximum / height, Math.sqrt(32 * 1024 * 1024 / (width * height))));
    const ordered = canvases.map((canvas, index) => ({ canvas, index })).sort((a, b) => b.canvas.height - a.canvas.height || a.index - b.index);
    let layout: { width: number; height: number; scale: number; regions: AtlasRegion[] } | undefined;
    // Compact the existing shelves without changing piece/vertex order or adding color storage.
    for (const factor of [.75, .875, 1, 1.125, 1.25, 1.375, 1.5, 1.75, 2]) {
      const width = Math.min(maximum, Math.max(minimumWidth, Math.ceil(Math.sqrt(area) * factor))), regions: AtlasRegion[] = [];
      let x = 2, y = 2, rowHeight = 0;
      for (const { canvas, index } of ordered) {
        if (x + canvas.width + 2 > width) { x = 2; y += rowHeight + 4; rowHeight = 0; }
        regions[index] = { x, y, width: canvas.width, height: canvas.height }; x += canvas.width + 4; rowHeight = Math.max(rowHeight, canvas.height);
      }
      const height = y + rowHeight + 2, scale = densityFor(width, height);
      if (minimumWidth <= maximum && height <= maximum && (!layout || scale > layout.scale || scale === layout.scale && width * height < layout.width * layout.height)) layout = { width, height, scale, regions };
    }
    if (!layout) throw new Error('动态拼图纹理超过设备限制');
    this.regions.push(...layout.regions);
    const canvas = document.createElement('canvas'); canvas.width = layout.width; canvas.height = layout.height;
    const ctx = canvas.getContext('2d')!;
    canvases.forEach((source, i) => { const region = this.regions[i]!; ctx.drawImage(source, region.x, region.y); });
    const device = engine.device;
    this.layoutWidth = canvas.width; this.layoutHeight = canvas.height;
    // Keep the inexpensive contour mask, but render picture pixels at the native HYA density.
    const scale = layout.scale;
    this.texture = device.createTexture({ label: 'Jigsaw wallpaper RTT', size: [Math.floor(canvas.width * scale), Math.floor(canvas.height * scale)], format: 'rgba8unorm-srgb', usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC });
    for (const region of this.regions) {
      const x = Math.round(region.x * this.texture.width / canvas.width), y = Math.round(region.y * this.texture.height / canvas.height);
      this.colorRegions.push({ x, y, width: Math.round((region.x + region.width) * this.texture.width / canvas.width) - x, height: Math.round((region.y + region.height) * this.texture.height / canvas.height) - y });
    }
    this.mask = device.createTexture({ label: 'Jigsaw cut atlas', size: [canvas.width, canvas.height], format: 'rgba8unorm', usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST | GPUTextureUsage.RENDER_ATTACHMENT });
    this.ownsMedia = !animation;
    this.media = animation ?? device.createTexture({ label: 'Jigsaw shared media', size: [image.width, image.height], format: 'rgba8unorm-srgb', usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST | GPUTextureUsage.RENDER_ATTACHMENT });
    this.values[91] = animation?.format === 'rgba8unorm' ? 1 : 0;
    if (puzzle.cutStyle === 'glass') {
      this.desk = device.createTexture({ label: 'Jigsaw glass environment', size: [deskImage.width, deskImage.height], format: 'rgba8unorm-srgb', usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST | GPUTextureUsage.RENDER_ATTACHMENT });
      device.queue.copyExternalImageToTexture({ source: deskImage }, { texture: this.desk }, [deskImage.width, deskImage.height]);
    }
    device.queue.copyExternalImageToTexture({ source: canvas }, { texture: this.mask }, [canvas.width, canvas.height]);
    if (this.ownsMedia) device.queue.copyExternalImageToTexture({ source: image }, { texture: this.media }, [image.width, image.height]);
    const vertices: number[] = [];
    this.regions.forEach((region, i) => {
      const piece = sources[i], color = this.colorRegions[i]!;
      for (const [u, v] of [[0, 0], [0, 1], [1, 1], [0, 0], [1, 1], [1, 0]]) {
        const au = (color.x + u! * color.width) / this.texture.width, av = (color.y + v! * color.height) / this.texture.height;
        vertices.push(au * 2 - 1, 1 - av * 2,
          piece ? (piece.x + u! * piece.width + puzzle.width / 2) / puzzle.width : u!,
          piece ? (piece.y + v! * piece.height + puzzle.height / 2) / puzzle.height : v!, (region.x + u! * region.width) / canvas.width, (region.y + v! * region.height) / canvas.height);
      }
    });
    this.vertices = device.createBuffer({ label: 'Jigsaw RTT quads', size: vertices.length * 4, usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST });
    device.queue.writeBuffer(this.vertices, 0, new Float32Array(vertices));
    this.uniform = device.createBuffer({ label: 'Jigsaw wallpaper parameters', size: this.values.byteLength, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    this.values.set([image.width, image.height, puzzle.width, puzzle.height], 8);
    this.values.set([0, 0, 1, 0], 92 + puzzle.pieces.length * 4);
    for (let i = 0; i < 16; i++) this.values[14 + i * 4] = -100;
  }
  async init(): Promise<void> {
    const device = this.engine.device, module = device.createShaderModule({ label: 'Jigsaw wallpaper WGSL', code: WALLPAPER_SHADER });
    const errors = (await module.getCompilationInfo()).messages.filter(message => message.type === 'error');
    if (errors.length) throw new Error(errors.map(error => error.message).join('\n'));
    this.pipeline = await device.createRenderPipelineAsync({ label: 'Jigsaw wallpaper RTT', layout: 'auto',
      vertex: { module, entryPoint: 'vs', buffers: [{ arrayStride: 24, attributes: [0, 1, 2].map(location => ({ shaderLocation: location, offset: location * 8, format: 'float32x2' as const })) }] },
      fragment: { module, entryPoint: 'fs', targets: [{ format: 'rgba8unorm-srgb' }] } });
    this.group = this.bindEnvironment(this.desk ?? this.media);
  }
  private bindEnvironment(texture: GPUTexture): GPUBindGroup {
    const device = this.engine.device;
    return device.createBindGroup({ layout: this.pipeline.getBindGroupLayout(0), entries: [
      { binding: 0, resource: { buffer: this.uniform } }, { binding: 1, resource: device.createSampler({ minFilter: 'linear', magFilter: 'linear' }) },
      { binding: 2, resource: this.media.createView() }, { binding: 3, resource: this.mask.createView() },
      { binding: 4, resource: texture.createView() },
    ] });
  }
  get revision() { return this.frame; }
  uv(index: number): readonly [number, number, number, number] {
    if (this.puzzle.sphere) index = 0;
    const r = this.colorRegions[index]!; return [r.x / this.texture.width, r.y / this.texture.height, (r.x + r.width) / this.texture.width, (r.y + r.height) / this.texture.height];
  }
  setAnimatedDesk(texture?: GPUTexture): void {
    if (!this.desk || this.destroyed) return;
    // The light owner outlives this atlas. Borrow its live view without a second upload.
    if (texture) this.animatedDeskGroup ??= this.bindEnvironment(texture);
    this.animatedDeskActive = !!texture;
  }
  update(delta: number, settings: WallpaperSettings, pointer: Point, playing: boolean, video?: HTMLVideoElement, force = false, view?: DeskView, fusion = 0, animation?: GPUTexture, sourceRevision?: number): void {
    if (this.destroyed) return;
    if (playing) this.time += Math.min(delta / 1000, .05);
    let geometryChanged = false;
    const set = (index: number, value: number) => { const rounded = Math.fround(value); if (this.values[index] !== rounded) { this.values[index] = rounded; geometryChanged = true; } };
    if (this.puzzle.cutStyle === 'glass') {
      for (const group of this.puzzle.groups) for (const id of group.pieces) {
        const index = 92 + id * 4, angle = group.angle * Math.PI / 2;
        set(index, group.x); set(index + 1, group.y); set(index + 2, Math.cos(angle)); set(index + 3, Math.sin(angle));
      }
      const pane = this.puzzle.groups.length === 1 ? this.puzzle.groups[0]! : { x: 0, y: 0, angle: 0 };
      const paneIndex = 92 + (this.puzzle.pieces.length + 1) * 4, paneAngle = pane.angle * Math.PI / 2;
      [pane.x, pane.y, Math.cos(paneAngle), Math.sin(paneAngle)].forEach((value, i) => set(paneIndex + i, value));
      set(88, this.puzzle.impact?.x ?? 0); set(89, this.puzzle.impact?.y ?? 0); set(90, fusion);
      const width = this.engine.displayWidth, height = this.engine.displayHeight, scale = Math.max(width / this.deskImage.width, height / this.deskImage.height);
      [view ? view.x + view.width / 2 : width / 2, view ? view.y + view.height / 2 : height / 2, view?.scale ?? 1, 1,
        view?.center.x ?? 0, view?.center.y ?? 0, width, height, this.animatedDeskActive ? width : this.deskImage.width * scale,
        this.animatedDeskActive ? height : this.deskImage.height * scale, this.puzzle.pieces.length, +this.animatedDeskActive].forEach((value, i) => set(76 + i, value));
    }
    const sourceChanged = sourceRevision !== undefined && sourceRevision !== this.sourceRevision;
    // Glass glints use pointer.x even without parallax. A still photo has no independent clock.
    const pointerChanged = (settings.parallax || this.puzzle.cutStyle === 'glass') && Math.fround(pointer.x) !== this.values[4]
      || settings.parallax && Math.fround(pointer.y) !== this.values[5];
    const timed = !!video || (!!animation && sourceRevision === undefined) || settings.effect !== 'none' || settings.particles;
    const tick = playing && (timed || pointerChanged) && this.time - this.lastFrame >= 1 / 30;
    if (!force && !geometryChanged && !sourceChanged && !tick) return;
    this.sourceRevision = sourceRevision ?? -1;
    this.lastFrame = this.time;
    const device = this.engine.device;
    if (animation && this.ownsMedia) {
      const copy = device.createCommandEncoder({ label: 'Jigsaw HYA shared frame' });
      copy.copyTextureToTexture({ texture: animation }, { texture: this.media }, [this.media.width, this.media.height]); device.queue.submit([copy.finish()]);
    }
    if (video && video.readyState >= 2 && video.currentTime !== this.lastVideoTime) {
      // Video dimensions may exceed the normalized poster: upload a scaled shared frame.
      const canvas = this.videoFrame ??= Object.assign(document.createElement('canvas'), { width: this.media.width, height: this.media.height });
      canvas.getContext('2d')!.drawImage(video, 0, 0, canvas.width, canvas.height);
      device.queue.copyExternalImageToTexture({ source: canvas }, { texture: this.media }, [canvas.width, canvas.height]); this.lastVideoTime = video.currentTime;
    }
    this.values.set([this.time, EFFECTS.indexOf(settings.effect), +settings.parallax, +settings.particles]);
    if (playing || force) {
      this.values.set([pointer.x, pointer.y, settings.intensity, settings.speed], 4);
      const slot = this.frame % 16; this.values.set([pointer.x, pointer.y, this.time, 0], 12 + slot * 4);
    }
    device.queue.writeBuffer(this.uniform, 0, this.values);
    const encoder = device.createCommandEncoder({ label: 'Jigsaw wallpaper frame' });
    const pass = encoder.beginRenderPass({ colorAttachments: [{ view: this.texture.createView(), clearValue: [0, 0, 0, 0], loadOp: 'clear', storeOp: 'store' }] });
    pass.setPipeline(this.pipeline); pass.setBindGroup(0, this.animatedDeskActive ? this.animatedDeskGroup! : this.group); pass.setVertexBuffer(0, this.vertices);
    this.fused = this.puzzle.cutStyle === 'glass' && fusion >= 1;
    if (this.fused) pass.draw(12, 1, this.puzzle.pieces.length * 6);
    else {
      // The last glass quad is invisible until fusion starts. Skip its full-size mask pass.
      const hiddenPane = this.puzzle.cutStyle === 'glass' && fusion <= 0;
      pass.draw((this.regions.length - Number(hiddenPane)) * 6);
    }
    pass.end(); device.queue.submit([encoder.finish()]); this.frame++;
  }
  private videoFrame?: HTMLCanvasElement;
  snapshot() { return { frames: this.frame, time: this.time, width: this.texture.width, height: this.texture.height, layoutWidth: this.layoutWidth, layoutHeight: this.layoutHeight, sharedTextures: this.desk ? 4 : 3, borrowedMedia: !this.ownsMedia, refraction: !!this.desk, composite: this.fused ? 'whole' : 'fragments' }; }
  destroy(): void { if (this.destroyed) return; this.destroyed = true; this.texture.destroy(); this.mask.destroy(); if (this.ownsMedia) this.media.destroy(); this.desk?.destroy(); this.vertices.destroy(); this.uniform.destroy(); }
}
