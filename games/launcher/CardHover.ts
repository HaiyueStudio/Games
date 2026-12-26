import type { HaiyueEngine } from '@haiyue/engine';
import { System, type World } from '@haiyue/engine/ecs';
import type { RenderCommandContext } from '@haiyue/engine/extension-authoring';
import { cardHoverPose } from './cardHoverMotion';
import type { DesktopRect } from './layout';

export interface HoverCard { id: string; rect: DesktopRect; amount: number }

const MAX_CARDS = 8;
const shader = `
struct Card { bounds:vec4f, pose:vec4f }
struct Hover { size:vec2f, count:u32, fadeWidth:f32, shelf:vec4f, cards:array<Card,8>, overlays:array<vec4f,4>, copyRect:vec4f }
@group(0) @binding(0) var<uniform> hover:Hover;
@group(0) @binding(1) var wallpaper:texture_2d<f32>;
@group(0) @binding(2) var srcTex:texture_2d<f32>;
@group(0) @binding(3) var srcSampler:sampler;
@vertex fn vs_main(@builtin(vertex_index) index:u32)->@builtin(position) vec4f {
 return vec4f(vec2f(f32((index<<1u)&2u),f32(index&2u))*2.0-1.0,0,1);
}
@fragment fn fs_main(@builtin(position) pixel:vec4f)->@location(0) vec4f {
 let uv=pixel.xy/hover.copyRect.zw;
 let point=uv*hover.size;
 var sample=point;
 var fade=1.0;
 var overlay=false;
 for(var index=0u;index<4u;index++) {
  let bounds=hover.overlays[index];
  if(all(bounds.zw>vec2f(0))&&all(point>=bounds.xy)&&all(point<bounds.xy+bounds.zw)) { overlay=true; }
 }
 if(!overlay&&all(point>=hover.shelf.xy)&&all(point<hover.shelf.xy+hover.shelf.zw)) {
  fade=smoothstep(0.0,hover.fadeWidth,point.x-hover.shelf.x)*smoothstep(0.0,hover.fadeWidth,hover.shelf.x+hover.shelf.z-point.x);
  for(var index=0u;index<hover.count;index++) {
   let card=hover.cards[index];let local=sample-card.bounds.xy;
   let outside=max(abs(local)-card.bounds.zw,vec2f(0));
   let weight=1.0-smoothstep(0.0,12.0,max(outside.x,outside.y));
   let shifted=local-vec2f(0,card.pose.w);
   let original=vec2f(card.pose.y*shifted.x+card.pose.z*shifted.y,-card.pose.z*shifted.x+card.pose.y*shifted.y)/card.pose.x+card.bounds.xy;
   sample=mix(sample,original,weight);
  }
  sample=clamp(sample,hover.shelf.xy+vec2f(.5),hover.shelf.xy+hover.shelf.zw-vec2f(.5));
 }
 let localUv=(sample/hover.size*hover.copyRect.zw-hover.copyRect.xy)/vec2f(textureDimensions(srcTex));
 let foreground=textureSampleLevel(srcTex,srcSampler,localUv,0);
 if(fade>=1.0) { return foreground; }
 return mix(textureSampleLevel(wallpaper,srcSampler,uv,0),foreground,fade);
}`;

export class CardHover extends System {
  private device!: GPUDevice;
  private uniform!: GPUBuffer;
  private pipeline!: GPURenderPipeline;
  private sampler!: GPUSampler;
  private bindings: GPUBindGroup | null = null;
  private source: GPUTexture | null = null;
  private wallpaper: GPUTexture | null = null;
  private readonly values = new Float32Array(8 + MAX_CARDS * 8 + 20);
  constructor(private readonly engine: HaiyueEngine, private readonly cards: () => HoverCard[], private readonly shelf: () => DesktopRect,
    private readonly background: () => GPUTexture | null, private readonly enabled: () => boolean, private readonly overlays: () => DesktopRect[] = () => []) {
    super(() => false); this.name = 'Game OS card hover';
  }
  async init(): Promise<void> {
    const device = this.engine.device; this.device = device;
    this.uniform = device.createBuffer({ label: 'Game OS card hover uniforms', size: this.values.byteLength, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    this.sampler = device.createSampler({ minFilter: 'linear', magFilter: 'linear' });
    const module = device.createShaderModule({ label: 'Game OS card hover', code: shader });
    this.pipeline = await device.createRenderPipelineAsync({ label: 'Game OS card hover', layout: 'auto',
      vertex: { module, entryPoint: 'vs_main' }, fragment: { module, entryPoint: 'fs_main', targets: [{ format: this.engine.format }] } });
  }
  record(_world: World, context: RenderCommandContext): this {
    const cards = this.cards().sort((first, second) => second.amount - first.amount).slice(0, MAX_CARDS);
    const wallpaper = this.background();
    if (!this.enabled() || !wallpaper) return this;
    const target = this.engine.context!.getCurrentTexture(), device = this.device;
    const shelf = this.shelf();
    // Copy only the shelf's physical pixels. Round outwards for fractional display scaling.
    const sx = target.width / this.engine.displayWidth, sy = target.height / this.engine.displayHeight;
    const x = Math.max(0, Math.floor(shelf.x * sx)), y = Math.max(0, Math.floor(shelf.y * sy));
    const width = Math.min(target.width, Math.ceil((shelf.x + shelf.width) * sx)) - x;
    const height = Math.min(target.height, Math.ceil((shelf.y + shelf.height) * sy)) - y;
    if (width <= 0 || height <= 0) return this;
    if (!this.source || this.source.width !== width || this.source.height !== height) {
      if (this.source) this.retire(this.source);
      this.source = device.createTexture({ label: 'Game OS card hover source', size: [width, height], format: this.engine.format, usage: GPUTextureUsage.COPY_DST | GPUTextureUsage.TEXTURE_BINDING });
      this.bindings = null;
    }
    if (!this.bindings || this.wallpaper !== wallpaper) {
      this.wallpaper = wallpaper;
      this.bindings = device.createBindGroup({ layout: this.pipeline.getBindGroupLayout(0), entries: [
        { binding: 0, resource: { buffer: this.uniform } }, { binding: 1, resource: wallpaper.createView() },
        { binding: 2, resource: this.source.createView() }, { binding: 3, resource: this.sampler }] });
    }
    this.values.set([this.engine.displayWidth, this.engine.displayHeight, 0, this.engine.displayWidth < 600 ? 32 : 52, shelf.x, shelf.y, shelf.width, shelf.height]);
    new Uint32Array(this.values.buffer)[2] = cards.length;
    cards.forEach((card, index) => {
      const pose = cardHoverPose(card.amount), rectangle = card.rect;
      this.values.set([rectangle.x + rectangle.width / 2, rectangle.y + rectangle.height / 2, rectangle.width / 2, rectangle.height / 2,
        pose.scale, Math.cos(pose.rotation), Math.sin(pose.rotation), pose.lift], 8 + index * 8);
    });
    this.values.fill(0, 8 + MAX_CARDS * 8);
    this.overlays().slice(0, 4).forEach((rect, index) => this.values.set([rect.x, rect.y, rect.width, rect.height], 8 + MAX_CARDS * 8 + index * 4));
    this.values.set([x, y, target.width, target.height], this.values.length - 4);
    device.queue.writeBuffer(this.uniform, 0, this.values);
    context.encoder.copyTextureToTexture({ texture: target, origin: [x, y] }, { texture: this.source }, [width, height]);
    const pass = context.encoder.beginRenderPass({ label: 'Game OS shelf composite',
      colorAttachments: [{ view: target.createView(), loadOp: 'load', storeOp: 'store' }] });
    pass.setPipeline(this.pipeline); pass.setBindGroup(0, this.bindings);
    pass.setScissorRect(x, y, width, height); pass.draw(3); pass.end();
    return this;
  }
  private retire(texture: GPUTexture | GPUBuffer): void {
    void this.device.queue.onSubmittedWorkDone().then(() => texture.destroy(), () => texture.destroy());
  }
  override destroy(): this {
    if (this.source) { this.retire(this.source); this.source = null; }
    if (this.uniform) this.retire(this.uniform);
    this.bindings = null; this.wallpaper = null; return super.destroy();
  }
}
