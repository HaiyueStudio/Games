import type { JigsawSkin } from '../ui/i18n';
import { COSMOS_SHADER } from './cosmosShader';
import { CRYSTAL_SHADER } from './crystalShader';

type AnimatedSkin = Exclude<JigsawSkin, 'wood'>;
interface Pipelines { backdrop: GPURenderPipeline; crystals?: GPURenderPipeline; ui: GPURenderPipeline }

/** One pair of stable render targets shared by the tabletop, glass and native GUI. */
export class SkinLight {
  readonly desk: GPUTexture;
  readonly controls: GPUTexture;
  private readonly deskView: GPUTextureView;
  private readonly controlsView: GPUTextureView;
  private readonly uniforms: GPUBuffer;
  private readonly group: GPUBindGroup;
  private readonly layout: GPUPipelineLayout;
  private readonly cache = new Map<AnimatedSkin, Pipelines>();
  private active: Pipelines;
  private readonly data = new Float32Array([.5, .5, 0, 1]);
  private readonly reduced = matchMedia('(prefers-reduced-motion: reduce)');
  private x = .5;
  private y = .5;
  private elapsed = 0;
  private cadence = 0;
  frames = 0;

  private readonly device: GPUDevice;

  constructor(device: GPUDevice, skin: AnimatedSkin) {
    this.device = device;
    const texture = (label: string, width: number, height: number) => device.createTexture({
      label: 'Jigsaw ' + skin + ' ' + label, size: [width, height], format: 'rgba8unorm-srgb',
      usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING,
    });
    this.desk = texture('desk', 1280, 896);
    this.controls = texture('controls', 960, 640);
    this.deskView = this.desk.createView(); this.controlsView = this.controls.createView();
    this.uniforms = device.createBuffer({ label: 'Jigsaw ' + skin + ' light', size: this.data.byteLength, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    const bindings = device.createBindGroupLayout({ entries: [{ binding: 0, visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT, buffer: {} }] });
    this.group = device.createBindGroup({ layout: bindings, entries: [{ binding: 0, resource: { buffer: this.uniforms } }] });
    this.layout = device.createPipelineLayout({ bindGroupLayouts: [bindings] });
    this.active = this.createPipelines(skin);
    this.cache.set(skin, this.active);
  }

  select(skin: AnimatedSkin): void {
    let next = this.cache.get(skin);
    if (!next) { next = this.createPipelines(skin); this.cache.set(skin, next); }
    if (this.active !== next) {
      this.active = next;
      // Force a new first frame even while paused or under reduced motion.
      this.data[3] = -1;
    }
  }

  private createPipelines(skin: AnimatedSkin): Pipelines {
    const device = this.device, layout = this.layout;
    const module = device.createShaderModule({ label: 'Jigsaw ' + skin + ' WGSL', code: skin === 'cosmos' ? COSMOS_SHADER : CRYSTAL_SHADER });
    const pipeline = (entryPoint: string, gems = false) => device.createRenderPipeline({
      label: 'Jigsaw ' + skin + ' ' + entryPoint, layout, vertex: { module, entryPoint: gems ? 'gemVertex' : 'fullscreen' },
      primitive: { topology: gems ? 'triangle-strip' : 'triangle-list' },
      fragment: { module, entryPoint, targets: [{ format: this.desk.format, ...(gems ? { blend: {
        color: { srcFactor: 'src-alpha', dstFactor: 'one-minus-src-alpha' }, alpha: { srcFactor: 'zero', dstFactor: 'one' },
      } as GPUBlendState } : {}) }] },
    });
    return { backdrop: pipeline('desk'), ui: pipeline('ui'), ...(skin === 'crystal' ? { crystals: pipeline('gem', true) } : {}) };
  }

  pointer(x: number, y: number): void { this.x = x; this.y = y; }

  update(deltaMs: number, playing: boolean, width: number, height: number): boolean {
    const { backdrop, crystals, ui } = this.active;
    const aspect = Math.fround(width / Math.max(height, 1));
    const animate = playing && !this.reduced.matches;
    const delta = animate ? Math.min(100, Math.max(0, deltaMs)) : 0;
    this.cadence += delta; this.elapsed += delta;
    if (this.frames && this.data[3] === aspect && (!animate || this.cadence < 1000 / 30)) return false;
    const dt = animate ? this.elapsed / 1000 : 0;
    this.cadence %= 1000 / 30; this.elapsed = 0;
    const follow = 1 - Math.exp(-dt * 7);
    this.data[0] = this.data[0]! + (this.x - this.data[0]!) * follow;
    this.data[1] = this.data[1]! + (this.y - this.data[1]!) * follow;
    this.data[2] = this.data[2]! + dt; this.data[3] = aspect;
    this.device.queue.writeBuffer(this.uniforms, 0, this.data);
    const encoder = this.device.createCommandEncoder({ label: 'Jigsaw skin lighting' });
    const draw = (view: GPUTextureView, pipeline: GPURenderPipeline) => {
      const pass = encoder.beginRenderPass({ colorAttachments: [{ view, loadOp: 'clear', storeOp: 'store', clearValue: [0, 0, 0, 1] }] });
      pass.setBindGroup(0, this.group); pass.setPipeline(pipeline); pass.draw(3);
      if (pipeline === backdrop && crystals) { pass.setPipeline(crystals); pass.draw(4, 24); }
      pass.end();
    };
    draw(this.deskView, backdrop); draw(this.controlsView, ui);
    this.device.queue.submit([encoder.finish()]); this.frames++; return true;
  }

  destroy(): void { this.controls.destroy(); this.desk.destroy(); this.uniforms.destroy(); }
}
