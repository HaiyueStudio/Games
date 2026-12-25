import type { ParsedAnimation } from '@haiyue/animation-spec';
import { JigsawInput } from './JigsawInput';
import { MAP_SIZE, INPUT_HEIGHT } from './jigsawMap';
import { boundTextures, feedbackBuffers, usesJigsawInput, type PuzzleShader, type ShaderStage } from './hyaShader';

interface Stage {
  pipeline: GPURenderPipeline;
  uniform: GPUBuffer;
  data: Float32Array<ArrayBuffer>;
  frame: GPUBindGroup;
  inputs: GPUBindGroup[];
  outputs: GPUTextureView[];
  times: { offset: number; previous: boolean }[];
}
interface Picture { view: GPUTextureView; width: number; height: number }

/** ShaderLab frame-uniforms-v1. All stages share one command submission and a stable Image RTT. */
export class PuzzleShaderPass {
  private readonly device: GPUDevice;
  private readonly clock = new Float32Array(16);
  private readonly stages: Stage[] = [];
  private readonly owned: (GPUBuffer | GPUTexture)[] = [];
  private empty!: GPUBindGroup;
  private destroyed = false;
  private lastTime = -1;
  private lastCycle = 0;
  input?: JigsawInput;
  private pressed = false;
  private pointerDirty = false;
  private frame = 0;
  readonly ready: Promise<void>;

  constructor(device: GPUDevice, target: GPUTexture, shader: PuzzleShader, resources: ParsedAnimation['resources'], imageBudget: number) {
    this.device = device;
    this.clock.set([target.width, target.height, 1]);
    this.ready = this.initialize(target, shader, resources, imageBudget);
  }

  private texture(width: number, height: number, format: GPUTextureFormat, label: string): GPUTexture {
    const texture = this.device.createTexture({ label: 'Jigsaw shader ' + label, size: [width, height], format,
      usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_DST });
    this.owned.push(texture);
    return texture;
  }

  private async loadImages(shader: PuzzleShader, resources: ParsedAnimation['resources'], budget: number) {
    const byResource = new Map<string, Picture>(), images = new Map<string, Picture>();
    for (const texture of boundTextures(shader)) {
      const id = texture.resources[0];
      let image = byResource.get(id);
      if (!image) {
        const resource = resources.find(r => r.id === id && r.type === 'image');
        if (!resource || !/^data:image\/(png|jpeg|webp);base64,/.test(resource.uri)) throw new Error('HYA 着色器需要内嵌二维图片');
        const blob = await (await fetch(resource.uri)).blob();
        if (this.destroyed) break;
        const bitmap = await createImageBitmap(blob, { premultiplyAlpha: 'none', colorSpaceConversion: 'none' });
        try {
          if (this.destroyed) break;
          const { width, height } = bitmap;
          budget -= width * height * 4;
          if (Math.max(width, height) > Math.min(4096, this.device.limits.maxTextureDimension2D) || budget < 0)
            throw new Error('HYA 着色器图片超出拼图渲染预算');
          const gpu = this.texture(width, height, 'rgba8unorm', id);
          this.device.queue.copyExternalImageToTexture({ source: bitmap }, { texture: gpu }, [width, height]);
          image = { width, height, view: gpu.createView() };
          byResource.set(id, image);
        } finally { bitmap.close(); }
      }
      images.set(texture.id, image);
    }
    return images;
  }

  private async initialize(target: GPUTexture, shader: PuzzleShader, resources: ParsedAnimation['resources'], budget: number): Promise<void> {
    const device = this.device, visibility = GPUShaderStage.FRAGMENT;
    const images = await this.loadImages(shader, resources, budget);
    if (this.destroyed) return;
    const black = this.texture(1, 1, 'rgba8unorm', 'empty channel'), fallback = black.createView();
    device.queue.writeTexture({ texture: black }, new Uint8Array([0, 0, 0, 255]), {}, [1, 1]);
    let jigsaw: GPUTextureView | undefined;
    if (shader.passes.some(usesJigsawInput)) {
      const texture = this.texture(MAP_SIZE, INPUT_HEIGHT, 'rgba8unorm', 'jigsaw-input-v1');
      this.input = new JigsawInput(device, texture);
      jigsaw = texture.createView();
    }
    const layouts = [
      device.createBindGroupLayout({ entries: [{ binding: 0, visibility, buffer: { minBindingSize: 272 } }] }),
      device.createBindGroupLayout({ entries: [] }),
      device.createBindGroupLayout({ entries: [{ binding: 0, visibility, sampler: {} }, ...[1, 2, 3, 4].map(binding => ({ binding, visibility, texture: {} }))] }),
    ] as const;
    this.empty = device.createBindGroup({ layout: layouts[1], entries: [] });
    const sampler = device.createSampler({ minFilter: 'linear', magFilter: 'linear', addressModeU: 'repeat', addressModeV: 'repeat' });
    const layout = device.createPipelineLayout({ bindGroupLayouts: layouts });
    const pipelines = await Promise.all(shader.passes.map(stage => this.compile(stage, layout, stage.id === 'image' ? target.format : 'rgba16float')));
    if (this.destroyed) return;

    const feedback = feedbackBuffers(shader);
    const outputs = shader.passes.map(stage => stage.id === 'image' ? [target.createView()] :
      Array.from({ length: feedback.has(stage.id) ? 2 : 1 }, () => this.texture(target.width, target.height, 'rgba16float', stage.id).createView()));
    for (const [index, stage] of shader.passes.entries()) {
      const data = new Float32Array(68);
      for (const { slot, value } of shader.parameters) {
        const offset = 36 + slot * 4;
        if (typeof value === 'string') {
          const rgb = Number.parseInt(value.slice(1), 16);
          data.set([(rgb >> 16) / 255, ((rgb >> 8) & 255) / 255, (rgb & 255) / 255, 1], offset);
        } else data[offset] = Number(value);
      }
      const uniform = device.createBuffer({ label: 'Jigsaw shader frame', size: data.byteLength, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
      this.owned.push(uniform);
      const frame = device.createBindGroup({ layout: layouts[0], entries: [{ binding: 0, resource: { buffer: uniform } }] });
      const times: Stage['times'] = [];
      const channels = stage.channels.map((input, i) => {
        if (i === 3 && jigsaw && usesJigsawInput(stage)) {
          data.set([MAP_SIZE, INPUT_HEIGHT, 1], 16 + i * 4);
          times.push({ offset: 32 + i, previous: false });
          return [jigsaw];
        }
        if (input.kind === 'none') return [fallback];
        if (input.kind === 'texture') {
          const image = images.get(input.texture)!;
          data.set([image.width, image.height, 1], 16 + i * 4);
          return [image.view];
        }
        const source = shader.passes.findIndex(other => other.id === input.pass);
        const previous = source >= index;
        data.set([target.width, target.height, 1], 16 + i * 4);
        times.push({ offset: 32 + i, previous });
        // Earlier stages are already written. Self/forward inputs read the other target.
        return previous ? [...outputs[source]!].reverse() : outputs[source]!;
      });
      const inputs = Array.from({ length: channels.some(pair => pair.length === 2) ? 2 : 1 }, (_, parity) =>
        device.createBindGroup({ layout: layouts[2], entries: [{ binding: 0, resource: sampler },
          ...channels.map((pair, i) => ({ binding: i + 1, resource: pair[parity] ?? pair[0]! }))] }));
      this.stages.push({ pipeline: pipelines[index]!, uniform, data, frame, inputs, outputs: outputs[index]!, times });
    }
  }

  private async compile(stage: ShaderStage, layout: GPUPipelineLayout, format: GPUTextureFormat): Promise<GPURenderPipeline> {
    const label = 'Jigsaw HYA ' + (stage.id === 'image' ? 'Image' : stage.id);
    this.device.pushErrorScope('validation');
    let module: GPUShaderModule, error: GPUError | null;
    try { module = this.device.createShaderModule({ label, code: stage.wgsl }); }
    finally { error = await this.device.popErrorScope(); }
    if (error) throw new Error(label + ' 编译失败：' + error.message.slice(0, 300));
    if (this.destroyed) throw new DOMException('HYA 加载已取消', 'AbortError');
    return this.device.createRenderPipelineAsync({ label, layout,
      vertex: { module, entryPoint: 'hy_vertex' }, fragment: { module, entryPoint: 'hy_fragment', targets: [{ format }] } });
  }

  pointer(point: { x: number; y: number }, down: boolean): void {
    // ShaderLab keeps xy at the last drag position. Hovering while zw is negative
    // would move the camera while temporal shaders are accumulating old frames.
    if (down) {
      const x = point.x * this.clock[0]!, y = (1 - point.y) * this.clock[1]!;
      this.clock.set([x, y], 8);
      if (!this.pressed) this.clock.set([Math.max(x, 1e-7), Math.max(y, 1e-7)], 10);
      this.pointerDirty = true;
    } else if (this.pressed && !this.pointerDirty) this.releasePointer();
    this.pressed = down;
  }

  resetInput(): void {
    this.pressed = this.pointerDirty = false;
    this.clock.fill(0, 8, 12);
    this.input?.clearInput();
  }

  restartPuzzle(): void {
    if (!this.input) return;
    this.resetInput();
    this.lastTime = -1;
  }

  private releasePointer(): void {
    this.clock[10] = -Math.abs(this.clock[10]!);
    this.clock[11] = -Math.abs(this.clock[11]!);
  }

  apply(time: number, elapsedMs = 0, duration = 0): void {
    const cycle = duration > 0 ? Math.floor(elapsedMs / (duration * 1000)) : 0;
    if (this.destroyed || !this.stages.length || (cycle === this.lastCycle && time === this.lastTime)) return;
    const reset = cycle !== this.lastCycle || this.lastTime < 0 || time < this.lastTime;
    if (reset) this.frame = 0;
    const delta = reset ? 0 : Math.min(.1, time - this.lastTime);
    this.clock.set([time, delta, this.frame, delta ? 1 / delta : 0, 44100], 3);
    const now = new Date();
    this.clock.set([now.getFullYear(), now.getMonth() + 1, now.getDate(),
      now.getHours() * 3600 + now.getMinutes() * 60 + now.getSeconds() + now.getMilliseconds() / 1000], 12);
    this.input?.flush();
    const encoder = this.device.createCommandEncoder(), parity = this.frame % 2;
    const begin = (view: GPUTextureView) => encoder.beginRenderPass({ colorAttachments: [
      { view, loadOp: 'clear', storeOp: 'store', clearValue: [0, 0, 0, 0] }] });
    // After a loop the first frame only reads history slot 1. Slot 0 is overwritten before use.
    if (reset) for (const stage of this.stages) if (stage.outputs[1]) begin(stage.outputs[1]).end();
    for (const stage of this.stages) {
      stage.data.set(this.clock);
      for (const channel of stage.times) stage.data[channel.offset] = channel.previous ? (reset ? 0 : this.lastTime) : time;
      this.device.queue.writeBuffer(stage.uniform, 0, stage.data);
      const pass = begin(stage.outputs[parity] ?? stage.outputs[0]!);
      pass.setPipeline(stage.pipeline);
      pass.setBindGroup(0, stage.frame); pass.setBindGroup(1, this.empty);
      pass.setBindGroup(2, stage.inputs[parity] ?? stage.inputs[0]!);
      pass.draw(3); pass.end();
    }
    this.device.queue.submit([encoder.finish()]);
    // Even a click or final drag movement between frames gets one pressed frame.
    if (this.pointerDirty && !this.pressed) this.releasePointer();
    this.pointerDirty = false;
    this.frame++; this.lastTime = time; this.lastCycle = cycle;
  }

  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    for (const resource of this.owned) resource.destroy();
    this.owned.length = this.stages.length = 0;
  }
}
