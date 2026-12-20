import { DEFAULT_INDEXED_SPRITE_ATLAS_LIMITS, IndexedSpriteRenderer, type IndexedSpriteDrawCommand,
  type IndexedSpritePlaneDescriptor } from '@haiyue/extensions/experimental/indexed-sprite';
import type { IEngine } from '@haiyue/engine/extension-authoring';

interface Draw {
  pipeline: GPURenderPipeline;
  bindings: GPUBindGroup[];
  vertices: number;
  firstVertex: number;
  firstInstance: number;
  count: number;
}

export class LagoonSpriteBatches {
  private readonly owners = new Map<string, IndexedSpriteRenderer>();
  private readonly pages = new Set<IndexedSpriteRenderer>();
  private readonly sources = new Map<IndexedSpriteRenderer, readonly IndexedSpritePlaneDescriptor[]>();
  private readonly overflow = new Map<IndexedSpriteRenderer, IndexedSpriteRenderer[]>();
  private readonly prepared = new Map<IndexedSpriteRenderer, {
    commands: IndexedSpriteDrawCommand[]; draws: Draw[]; width: number; height: number;
  }>();

  constructor(private readonly engine: IEngine, private readonly label: string) {}

  add(planes: readonly IndexedSpritePlaneDescriptor[]): IndexedSpriteRenderer {
    const renderer = this.createPage(planes);
    this.sources.set(renderer, planes);
    for (const plane of planes) this.owners.set(plane.id, renderer);
    return renderer;
  }

  private createPage(planes: readonly IndexedSpritePlaneDescriptor[]): IndexedSpriteRenderer {
    const renderer = new IndexedSpriteRenderer(this.engine.device, planes, [], {
      targetFormat: this.engine.format, sampleCount: this.engine.msaaSamples, label: this.label,
      limits: { ...DEFAULT_INDEXED_SPRITE_ATLAS_LIMITS, maxTextureDimension2D: Math.min(3072, this.engine.device.limits.maxTextureDimension2D) },
    });
    try { renderer.uploadAll(); }
    catch (error) { renderer.dispose(); throw error; }
    this.pages.add(renderer);
    return renderer;
  }

  remove(page: IndexedSpriteRenderer): void {
    for (const [id, owner] of this.owners) if (owner === page) this.owners.delete(id);
    this.trimOverflow(page, 0);
    this.sources.delete(page);
    this.release(page);
  }

  private release(page: IndexedSpriteRenderer): void {
    this.pages.delete(page);
    this.prepared.delete(page);
    page.dispose();
  }

  private trimOverflow(owner: IndexedSpriteRenderer, count: number): void {
    const extra = this.overflow.get(owner);
    if (!extra) return;
    while (extra.length > count) this.release(extra.pop()!);
    if (!extra.length) this.overflow.delete(owner);
  }

  // Each renderer owns one instance buffer. Reusing it for a second render()
  // would overwrite the first range before its bundle is executed.
  private extraPage(owner: IndexedSpriteRenderer, index: number): IndexedSpriteRenderer {
    let extra = this.overflow.get(owner);
    if (!extra) this.overflow.set(owner, extra = []);
    if (!extra[index]) {
      // The full-size backdrop is always the first command, never in an overflow range.
      const planes = this.sources.get(owner)!.filter(plane => plane.id !== 'lagoon' && plane.id !== 'home');
      extra.push(this.createPage(planes));
    }
    return extra[index]!;
  }

  prepare(commands: readonly IndexedSpriteDrawCommand[], width: number, height: number): GPURenderBundle {
    const byPage = new Map<IndexedSpriteRenderer, { commands: IndexedSpriteDrawCommand[]; draws: Draw[]; nextDraw: number }>();
    const runs: { page: IndexedSpriteRenderer; start: number; end: number }[] = [];
    const counts = new Map<IndexedSpriteRenderer, number>();
    const limit = DEFAULT_INDEXED_SPRITE_ATLAS_LIMITS.maxDrawCommandsPerFrame;
    for (const command of commands) {
      const owner = this.owners.get(command.spriteId)!;
      const offset = counts.get(owner) ?? 0;
      counts.set(owner, offset + 1);
      const page = offset < limit ? owner : this.extraPage(owner, Math.floor(offset / limit) - 1);
      let batch = byPage.get(page);
      if (!batch) { batch = { commands: [], draws: [], nextDraw: 0 }; byPage.set(page, batch); }
      const index = batch.commands.length;
      batch.commands.push(command);
      const previous = runs.at(-1);
      if (previous?.page === page) previous.end++;
      else runs.push({ page, start: index, end: index + 1 });
    }
    for (const owner of this.overflow.keys()) {
      this.trimOverflow(owner, Math.max(0, Math.ceil((counts.get(owner) ?? 0) / limit) - 1));
    }
    for (const page of this.prepared.keys()) if (!byPage.has(page)) this.prepared.delete(page);
    // Upload once per atlas. Replay ranges in the original scene order so
    // transparent and stacked tiles keep their existing compositing order.
    for (const [page, batch] of byPage) {
      const previous = this.prepared.get(page);
      if (previous?.width === width && previous.height === height && previous.commands.length === batch.commands.length &&
          batch.commands.every((command, index) => command === previous.commands[index])) {
        batch.draws = previous.draws;
        continue;
      }
      let pipeline: GPURenderPipeline | undefined;
      const bindings: GPUBindGroup[] = [];
      const capture: Pick<GPURenderPassEncoder, 'setBindGroup' | 'setPipeline' | 'draw'> = {
        setPipeline: value => { pipeline = value; },
        setBindGroup: (index, binding) => { if (binding) bindings[index] = binding; },
        draw: (vertices, count = 1, firstVertex = 0, firstInstance = 0) => {
          if (!pipeline) throw Error('Sprite draw has no pipeline');
          batch.draws.push({ pipeline, bindings: bindings.slice(), vertices, firstVertex, firstInstance, count });
        },
      };
      page.render(capture as GPURenderPassEncoder, batch.commands, width, height);
      this.prepared.set(page, { commands: batch.commands, draws: batch.draws, width, height });
    }
    const encoder = this.engine.device.createRenderBundleEncoder({ label: this.label,
      colorFormats: [this.engine.format], sampleCount: this.engine.msaaSamples });
    for (const { page, start, end } of runs) {
      const batch = byPage.get(page)!;
      for (let offset = start; offset < end;) {
        const draw = batch.draws[batch.nextDraw];
        if (!draw || offset < draw.firstInstance || offset >= draw.firstInstance + draw.count) {
          throw Error('Sprite batch does not cover its input instances');
        }
        const limit = draw.firstInstance + draw.count;
        const count = Math.min(end, limit) - offset;
        encoder.setPipeline(draw.pipeline);
        draw.bindings.forEach((binding, index) => encoder.setBindGroup(index, binding));
        encoder.draw(draw.vertices, count, draw.firstVertex, offset);
        offset += count;
        if (offset === limit) batch.nextDraw++;
      }
    }
    return encoder.finish({ label: this.label });
  }

  recover(device: GPUDevice): void {
    this.prepared.clear();
    for (const page of this.pages) { page.recover(device); page.uploadAll(); }
  }

  dispose(): void {
    for (const page of this.pages) page.dispose();
    this.pages.clear();
    this.sources.clear();
    this.overflow.clear();
    this.owners.clear();
    this.prepared.clear();
  }
}
