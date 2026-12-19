import type { PuzzleShader } from './hyaShader';

/** ShaderLab frame-uniforms-v1. One shared output for preview, poster and piece atlas. */
export class PuzzleShaderPass {
  private readonly device: GPUDevice;
  private readonly data = new Float32Array(68);
  private readonly uniform: GPUBuffer;
  private readonly black: GPUTexture;
  private readonly groups: GPUBindGroup[];
  private readonly output: GPUTextureView;
  private pipeline?: GPURenderPipeline;
  private destroyed = false;
  private lastTime = -1;
  private pressed = false;
  readonly ready: Promise<void>;

  constructor(device: GPUDevice, target: GPUTexture, shader: PuzzleShader) {
    this.device = device;
    this.output = target.createView();
    this.data.set([target.width, target.height, 1]);
    for (const { slot, value } of shader.parameters) {
      const offset = 36 + slot * 4;
      if (typeof value === 'string') {
        const rgb = Number.parseInt(value.slice(1), 16);
        this.data.set([(rgb >> 16) / 255, ((rgb >> 8) & 255) / 255, (rgb & 255) / 255, 1], offset);
      } else this.data[offset] = Number(value);
    }
    this.uniform = device.createBuffer({ label: 'Jigsaw shader frame', size: this.data.byteLength, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    this.black = device.createTexture({ label: 'Jigsaw shader empty channel', size: [1, 1], format: 'rgba8unorm', usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST });
    device.queue.writeTexture({ texture: this.black }, new Uint8Array([0, 0, 0, 255]), {}, [1, 1]);
    const visibility = GPUShaderStage.FRAGMENT;
    const inputs = [1, 2, 3, 4], view = this.black.createView();
    const layouts = [
      device.createBindGroupLayout({ entries: [{ binding: 0, visibility, buffer: { minBindingSize: this.data.byteLength } }] }),
      device.createBindGroupLayout({ entries: [] }),
      device.createBindGroupLayout({ entries: [{ binding: 0, visibility, sampler: {} }, ...inputs.map(binding => ({ binding, visibility, texture: {} }))] }),
    ] as const;
    const sampler = device.createSampler({ minFilter: 'linear', magFilter: 'linear', addressModeU: 'repeat', addressModeV: 'repeat' });
    this.groups = [
      device.createBindGroup({ layout: layouts[0], entries: [{ binding: 0, resource: { buffer: this.uniform } }] }),
      device.createBindGroup({ layout: layouts[1], entries: [] }),
      device.createBindGroup({ layout: layouts[2], entries: [{ binding: 0, resource: sampler }, ...inputs.map(binding => ({ binding, resource: view }))] }),
    ];
    const layout = device.createPipelineLayout({ bindGroupLayouts: layouts });
    this.ready = this.compile(shader.passes[0].wgsl, layout, target.format);
  }

  private async compile(code: string, layout: GPUPipelineLayout, format: GPUTextureFormat): Promise<void> {
    // Pop immediately so unrelated rendering cannot enter the import's error scope.
    this.device.pushErrorScope('validation');
    let module: GPUShaderModule, error: GPUError | null;
    try { module = this.device.createShaderModule({ label: 'Jigsaw HYA Image', code }); }
    finally { error = await this.device.popErrorScope(); }
    if (error) throw new Error('HYA 着色器编译失败：' + error.message.slice(0, 300));
    if (this.destroyed) return;
    const pipeline = await this.device.createRenderPipelineAsync({ label: 'Jigsaw HYA Image', layout,
      vertex: { module, entryPoint: 'hy_vertex' }, fragment: { module, entryPoint: 'hy_fragment', targets: [{ format }] } });
    if (!this.destroyed) this.pipeline = pipeline;
  }

  pointer(point: { x: number; y: number }, down: boolean): void {
    const x = point.x * this.data[0]!, y = (1 - point.y) * this.data[1]!;
    this.data.set([x, y], 8);
    if (down && !this.pressed) this.data.set([x, y], 10);
    else if (!down && this.pressed) this.data.set([-this.data[10]!, -this.data[11]!], 10);
    this.pressed = down;
  }

  apply(time: number): void {
    if (!this.pipeline || time === this.lastTime) return;
    const reset = this.lastTime < 0 || time < this.lastTime;
    const delta = reset ? 0 : Math.min(.1, time - this.lastTime);
    this.data.set([time, delta, reset ? 0 : this.data[5]! + 1, delta ? 1 / delta : 0, 44100], 3);
    this.lastTime = time;
    const now = new Date();
    this.data.set([now.getFullYear(), now.getMonth() + 1, now.getDate(),
      now.getHours() * 3600 + now.getMinutes() * 60 + now.getSeconds() + now.getMilliseconds() / 1000], 12);
    this.device.queue.writeBuffer(this.uniform, 0, this.data);
    const encoder = this.device.createCommandEncoder();
    const pass = encoder.beginRenderPass({ colorAttachments: [{ view: this.output, loadOp: 'clear', storeOp: 'store', clearValue: [0, 0, 0, 1] }] });
    pass.setPipeline(this.pipeline);
    this.groups.forEach((group, index) => pass.setBindGroup(index, group));
    pass.draw(3); pass.end();
    this.device.queue.submit([encoder.finish()]);
  }

  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    this.uniform.destroy(); this.black.destroy();
  }
}
