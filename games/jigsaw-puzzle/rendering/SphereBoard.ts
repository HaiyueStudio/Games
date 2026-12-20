import { isGroupPlaced, isPuzzleComplete, type Group, type Point, type Puzzle } from '../rules/model';
import { dot, RADIUS, tangent, tray, trayPosition, unit, type Vec3 } from '../rules/sphere';
import type { DeskView } from './JigsawScene';
import type { WallpaperAtlas } from './WallpaperAtlas';
import { SPHERE_SHADER } from './sphereShader';

function geometry(puzzle: Puzzle) {
  const data: number[] = [], contours: Point[][] = [];
  let radius = 0;
  // Project every subdivision back to unit length. Shared boundaries follow
  // identical great-circle arcs, even on the silhouette of a rotating ball.
  const steps = puzzle.pieces.length > 42 ? 4 : 6;
  for (const piece of puzzle.pieces) {
    const { normal, corners } = piece.face!, { right, down } = tangent(normal);
    const contour: Point[] = []; contours.push(contour);
    corners.forEach((a, index) => {
      const b = corners[(index+1)%corners.length]!;
      const sample = (s: number, t: number): Vec3 => {
        const r = steps-s-t;
        return unit(normal.x*r+a.x*s+b.x*t, normal.y*r+a.y*s+b.y*t, normal.z*r+a.z*s+b.z*t);
      };
      const emit = (s: number, t: number) => {
        const n = sample(s,t);
        data.push(n.x,n.y,n.z,dot(n,right),dot(n,down),dot(n,normal),1-(s+t)/steps,piece.id);
      };
      for (let s=0; s<steps; s++) {
        const n = sample(steps-s,s), x = dot(n,right), y = dot(n,down);
        radius = Math.max(radius,Math.hypot(x,y)); contour.push({x,y});
        for (let t=0; s+t<steps; t++) {
          emit(s,t); emit(s+1,t); emit(s,t+1);
          if (s+t+1 < steps) { emit(s+1,t); emit(s+1,t+1); emit(s,t+1); }
        }
      }
    });
  }
  return { vertices: new Float32Array(data), contours, scale: tray(puzzle.sphere!.count).step*.45/radius };
}

/** Single shared mesh and RTT for the globe, detached caps and lifted piece. */
export class SphereBoard {
  private readonly params = new Float32Array(20+92*4);
  private readonly uniform: GPUBuffer;
  private readonly vertex: GPUBuffer;
  private readonly main: GPURenderPipeline;
  private readonly shadow: GPURenderPipeline;
  private readonly bindings: GPUBindGroup;
  private readonly contours: Point[][];
  private readonly count: number;
  private surface?: GPUTexture;
  private revision = -1;
  private dirty = true;
  drag: { id: number; point: Point } | null = null;
  constructor(private readonly device: GPUDevice, private readonly puzzle: Puzzle, private readonly atlas: WallpaperAtlas) {
    const { vertices, contours, scale } = geometry(puzzle);
    this.contours = contours;
    this.count = vertices.length / 8;
    this.params.set([RADIUS,scale,-1,0],8);
    this.params.set(atlas.uv(0),16);
    const module = device.createShaderModule({ label: 'Jigsaw sphere WGSL', code: SPHERE_SHADER });
    const layout = device.createBindGroupLayout({ entries: [
      { binding: 0, visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT, buffer: {} },
      { binding: 1, visibility: GPUShaderStage.FRAGMENT, sampler: {} },
      { binding: 2, visibility: GPUShaderStage.FRAGMENT, texture: {} },
    ] });
    const pipelineLayout = device.createPipelineLayout({ bindGroupLayouts: [layout] });
    const targets: GPUColorTargetState[] = [{ format: 'rgba8unorm-srgb' }];
    this.main = device.createRenderPipeline({ label: 'Jigsaw spherical pieces', layout: pipelineLayout,
      vertex: { module, entryPoint: 'vs', buffers: [{ arrayStride: 32, attributes: [
        { shaderLocation:0,offset:0,format:'float32x3' },{ shaderLocation:1,offset:12,format:'float32x3' },
        { shaderLocation:2,offset:24,format:'float32' },{ shaderLocation:3,offset:28,format:'float32' },
      ] }] }, fragment: { module, entryPoint:'fs', targets } });
    this.shadow = device.createRenderPipeline({ label: 'Jigsaw sphere shadow', layout: pipelineLayout,
      vertex: { module, entryPoint:'shadowVs' }, fragment: { module, entryPoint:'shadowFs', targets } });
    this.vertex = device.createBuffer({ label:'Jigsaw sphere mesh', size:vertices.byteLength, usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST });
    device.queue.writeBuffer(this.vertex,0,vertices);
    this.uniform = device.createBuffer({ label:'Jigsaw sphere uniforms', size:this.params.byteLength, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    this.bindings = device.createBindGroup({ layout, entries: [
      { binding:0, resource:{ buffer:this.uniform } },
      { binding:1, resource:device.createSampler({ minFilter:'linear', magFilter:'linear' }) },
      { binding:2, resource:atlas.texture.createView() },
    ] });
  }
  pick(point: Point, portrait: boolean) {
    for (const group of this.puzzle.groups) {
      if (isGroupPlaced(group)) continue;
      const center = trayPosition(group, portrait);
      const x = (point.x-center.x)/this.params[9]!, y = (point.y-center.y)/this.params[9]!;
      if (x*x+y*y>1) continue;
      const path=this.contours[group.id]!;
      let hit=false;
      for (let i=0,j=path.length-1;i<path.length;j=i++) {
        const a=path[i]!, b=path[j]!;
        if ((a.y>y)!==(b.y>y) && x<(b.x-a.x)*(y-a.y)/(b.y-a.y)+a.x) hit=!hit;
      }
      if (hit) return group;
    }
    return null;
  }
  draw(view: DeskView, selected: Group | null) {
    const device=this.device, state=this.puzzle.sphere!;
    const density=Math.min(2,Math.max(1.3,devicePixelRatio),2560/Math.max(view.width,view.height));
    const w=Math.max(1,Math.round(view.width*density)), h=Math.max(1,Math.round(view.height*density));
    if (!this.surface || this.surface.width!==w || this.surface.height!==h) {
      this.surface?.destroy();
      this.surface=device.createTexture({ label:'Jigsaw sphere surface', size:[w,h], format:'rgba8unorm-srgb',
        usage:GPUTextureUsage.RENDER_ATTACHMENT|GPUTextureUsage.TEXTURE_BINDING });
      this.dirty=true;
    }
    const set=(offset:number,...values:number[])=>values.forEach((value,i)=>{
      const v=Math.fround(value);
      if(this.params[offset+i]!==v){this.params[offset+i]=v;this.dirty=true;}
    });
    set(0,view.center.x,view.center.y,view.width/view.scale,view.height/view.scale);
    set(4,Math.cos(state.yaw),Math.sin(state.yaw),Math.cos(state.pitch),Math.sin(state.pitch));
    set(10,selected?.id??-1,+isPuzzleComplete(this.puzzle),this.drag?.point.x??0,this.drag?.point.y??0,this.drag?.id??-1,+state.guided);
    for (const group of this.puzzle.groups) {
      const p=trayPosition(group,view.width<view.height);
      set(20+4*group.id,p.x,p.y,+isGroupPlaced(group),+(this.puzzle.pieces[group.id]!.face!.corners.length===5));
    }
    if (!this.dirty && this.revision===this.atlas.revision) return this.surface;
    this.revision=this.atlas.revision; this.dirty=false;
    device.queue.writeBuffer(this.uniform,0,this.params);
    const encoder=device.createCommandEncoder();
    const pass=encoder.beginRenderPass({colorAttachments:[{view:this.surface.createView(),loadOp:'clear',storeOp:'store',clearValue:[0,0,0,0]}]});
    pass.setPipeline(this.shadow); pass.setBindGroup(0,this.bindings); pass.draw(3);
    pass.setPipeline(this.main); pass.setVertexBuffer(0,this.vertex);
    pass.draw(this.count,this.drag?4:3); pass.end(); device.queue.submit([encoder.finish()]);
    return this.surface;
  }
  destroy() { this.surface?.destroy(); this.vertex.destroy(); this.uniform.destroy(); }
}
