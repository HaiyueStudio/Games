import { BasicMaterial, CartesianTransform3D, Entity, Mesh3D, createPlane3D, type Scene } from '@haiyue/engine';
import { ParticleEmitter3D } from '@haiyue/engine/components';
import { Particle3DRenderSystem } from '@haiyue/engine/systems';
import type { AssetHandle } from '@haiyue/engine/assets';
import type { GameEngine } from '../../session/GameEngine';
import type { CombatEvent, WeaponId } from '../rules/model';
import type { Vec3 } from '../maps/maps';
import { ExplosionEffects } from './ExplosionEffects';

export type VisualPart={entity:Entity;transform:CartesianTransform3D};
type Burst={part:VisualPart;emitter:ParticleEmitter3D;at:number;last:number};
const part=(name:string):VisualPart=>{const transform=new CartesianTransform3D();return {entity:new Entity(name).addComponent(transform),transform};};

function effectTexture(flame:boolean):HTMLCanvasElement {
  const canvas=document.createElement('canvas');canvas.width=canvas.height=96;const c=canvas.getContext('2d')!;
  if(flame){
    const g=c.createRadialGradient(48,48,2,48,48,46);g.addColorStop(0,'#fffef0');g.addColorStop(.19,'#fff3ac');g.addColorStop(.43,'#ffb738');g.addColorStop(.7,'rgba(255,83,8,.7)');g.addColorStop(1,'rgba(255,53,0,0)');c.fillStyle=g;
    c.beginPath();for(let i=0;i<24;i++){const a=i*Math.PI/12,r=i%2?13:30+(i%3)*8;c.lineTo(48+Math.cos(a)*r,48+Math.sin(a)*r);}c.closePath();c.fill();
    c.fillStyle=g;c.beginPath();c.arc(48,48,19,0,Math.PI*2);c.fill();
  }else{
    const g=c.createRadialGradient(48,48,2,48,48,45);g.addColorStop(0,'rgba(1,1,1,1)');g.addColorStop(.22,'rgba(3,3,3,1)');g.addColorStop(.42,'rgba(12,10,8,.85)');g.addColorStop(.72,'rgba(16,14,12,.38)');g.addColorStop(1,'rgba(12,10,8,0)');c.fillStyle=g;c.fillRect(0,0,96,96);
    c.strokeStyle='rgba(7,6,5,.55)';c.lineWidth=2;for(let i=0;i<7;i++){const a=i*2.399;c.beginPath();c.moveTo(48+Math.cos(a)*10,48+Math.sin(a)*10);c.lineTo(48+Math.cos(a)*34,48+Math.sin(a)*34);c.stroke();}
  }
  return canvas;
}

/** All temporary effects have fixed capacities. Simulation follows match time, including pause/reset. */
export class CombatEffects {
  readonly tracerMaterial=new BasicMaterial({color:[1,.67,.23,.85],blending:'additive',depthWrite:false});
  private plane=createPlane3D();
  private flameImage=effectTexture(true);private sootImage=effectTexture(false);
  private flame=new BasicMaterial({blending:'additive',depthWrite:false,cullMode:'none'});
  private soot=new BasicMaterial({blending:'normal',depthWrite:false,cullMode:'none'});
  private textures:AssetHandle<GPUTexture>[]=[];private disposed=false;
  private marks:{part:VisualPart;at:number;normal:Vec3}[]=[];
  private blood:Burst[]=[];private sparks:Burst[]=[];private smoke:Burst[]=[];
  private bloodCursor=0;private impactCursor=0;private markCursor=0;
  private renderer:Particle3DRenderSystem;
  private explosions:ExplosionEffects;
  constructor(private scene:Scene,engine:GameEngine,camera:Entity){
    this.renderer=new Particle3DRenderSystem(engine,camera,{priority:20,loadOp:'load'});scene.addSystem(this.renderer);
    this.explosions=new ExplosionEffects(scene);
    scene.world.addRuntimeIntegration({onDetach:()=>this.dispose()});
    for(let i=0;i<96;i++){const p=part('Bullet scar');p.entity.addComponent(new Mesh3D(this.plane,this.soot));p.entity.disabled=true;scene.add(p.entity);this.marks.push({part:p,at:-Infinity,normal:{x:0,y:0,z:1}});}
    for(let i=0;i<12;i++){
      this.blood.push(this.burst('Blood spray',new ParticleEmitter3D({maxParticles:24,emissionRate:0,burst:0,seed:101+i,lifetime:[.18,.5],speed:[.8,2.7],spread:.9,gravity:[0,-6,0],startSize:[.035,.09],endSize:[.012,.035],startColor:[.65,.018,.01,.96],endColor:[.18,.005,.003,0],blendMode:'normal',radial:true,depthWrite:false,sortMode:'back-to-front'})));
      this.sparks.push(this.burst('Impact sparks',new ParticleEmitter3D({maxParticles:18,emissionRate:0,burst:0,seed:301+i,lifetime:[.09,.3],speed:[1.8,5],spread:.95,gravity:[0,-7,0],startSize:[.015,.04],endSize:.005,startColor:[1,.76,.24,1],endColor:[1,.18,.01,0],blendMode:'additive',radial:true,depthWrite:false})));
      this.smoke.push(this.burst('Impact dust and smoke',new ParticleEmitter3D({maxParticles:10,emissionRate:0,burst:0,seed:501+i,lifetime:[.3,.85],speed:[.13,.55],spread:1.1,gravity:[0,.32,0],startSize:[.06,.13],endSize:[.26,.46],rotation:[0,6.28],angularVelocity:[-.6,.6],startColor:[.56,.53,.48,.42],endColor:[.4,.4,.38,0],blendMode:'normal',radial:true,depthWrite:false,sortMode:'back-to-front'})));
    }
  }
  async load(engine:GameEngine,signal:AbortSignal):Promise<void>{
    const manager=engine.assetManager;if(!manager)throw Error('Frontline effects require the Engine asset manager');
    const loaded=await Promise.allSettled([manager.loadTexture(this.flameImage,{signal,label:'Frontline muzzle flame'}),manager.loadTexture(this.sootImage,{signal,label:'Frontline bullet scar'})]);
    const handles=loaded.filter((r):r is PromiseFulfilledResult<AssetHandle<GPUTexture>>=>r.status==='fulfilled').map(r=>r.value),failure=loaded.find(r=>r.status==='rejected');
    if(this.disposed||signal.aborted||failure){for(const handle of handles)handle.release();if(failure?.status==='rejected')throw failure.reason;return;}
    this.textures=handles;const [flame,soot]=handles;
    // Ready GPU sources avoid the renderer's asynchronous white fallback on the first shot.
    this.flame.texture={get texture(){return flame!.value;}};this.soot.texture={get texture(){return soot!.value;}};
    await this.explosions.load(engine,signal);
  }
  private burst(name:string,emitter:ParticleEmitter3D):Burst {const p=part(name);p.entity.addComponent(emitter);this.scene.add(p.entity);return {part:p,emitter,at:-Infinity,last:0};}
  createFlash(parent:Entity):VisualPart {
    const root=part('Muzzle flame');parent.addChild(root.entity);root.entity.disabled=true;
    const sheets=[{pos:[0,0,-.025],rot:[0,0,0],size:[.22,.22,1]},{pos:[0,0,-.12],rot:[Math.PI/2,0,0],size:[.15,.3,1]},{pos:[0,0,-.12],rot:[0,Math.PI/2,0],size:[.3,.15,1]}];
    for(const sheet of sheets){const p=part('Flame sheet');p.transform.setPosition(...sheet.pos as [number,number,number]).setRotation(...sheet.rot as [number,number,number]).setScale(...sheet.size as [number,number,number]);p.entity.addComponent(new Mesh3D(this.plane,this.flame));root.entity.addChild(p.entity);}return root;
  }
  flash(root:VisualPart,muzzle:number,weapon:WeaponId,shot:number):void {
    root.entity.disabled=muzzle<=0;const size=(weapon==='pistol'?.7:weapon==='sniper'?1.2:1)*(.65+.35*Math.min(1,muzzle/.07));root.transform.setScale(size,size,size).setRotation(0,0,shot*2.399);
  }
  private emit(slot:Burst,pos:Vec3,direction:Vec3,amount:number,time:number):void {
    slot.part.transform.setPosition(pos.x,pos.y,pos.z);slot.emitter.restart(true);slot.emitter.direction=[direction.x,direction.y,direction.z];slot.emitter.emit(amount).advance(0);slot.at=slot.last=time;
  }
  receive(event:CombatEvent,time:number):void {
    if(event.kind==='explosion')this.explosions.emit(event.pos,time);
    else if(event.kind==='hit'){
      const d=event.direction??{x:0,y:0,z:-1};this.emit(this.blood[this.bloodCursor++%this.blood.length]!,event.pos,{x:-d.x,y:.45-d.y,z:-d.z},event.headshot?24:16,time);
    }else if(event.kind==='impact'&&event.normal){
      const n=event.normal,pos={x:event.pos.x+n.x*.014,y:event.pos.y+n.y*.014,z:event.pos.z+n.z*.014},mark=this.marks[this.markCursor++%this.marks.length]!;
      mark.at=time;mark.normal={...n};mark.part.entity.disabled=false;const size=.13+(this.markCursor%4)*.012;
      mark.part.transform.setPosition(pos.x,pos.y,pos.z).setRotation(-Math.asin(n.y),Math.atan2(n.x,n.z),this.markCursor*2.399).setScale(size,size,1);
      const i=this.impactCursor++%this.sparks.length;this.emit(this.sparks[i]!,pos,{x:n.x,y:n.y+.3,z:n.z},14,time);this.emit(this.smoke[i]!,pos,{x:n.x,y:n.y+.4,z:n.z},8,time);
    }
  }
  update(time:number):void {
    this.explosions.update(time);
    for(const mark of this.marks)mark.part.entity.disabled=time-mark.at>35;
    for(const slots of [this.blood,this.sparks,this.smoke])for(const slot of slots){if(time-slot.at>1){slot.emitter.clear();continue;}slot.emitter.advance(Math.max(0,Math.min(.1,time-slot.last)));slot.last=time;}
  }
  reset():void {this.explosions.reset();for(const mark of this.marks){mark.at=-Infinity;mark.part.entity.disabled=true;}for(const slots of [this.blood,this.sparks,this.smoke])for(const slot of slots){slot.at=-Infinity;slot.emitter.clear();}this.bloodCursor=this.impactCursor=this.markCursor=0;}
  dispose():void{if(this.disposed)return;this.disposed=true;this.reset();this.explosions.dispose();for(const handle of this.textures)handle.release();this.textures=[];}
  snapshot(){return {texturesReady:this.textures.length===2&&this.explosions.snapshot().ready,explosions:this.explosions.snapshot(),bulletMarks:this.marks.filter(m=>!m.part.entity.disabled).map(m=>({pos:Array.from(m.part.transform.position),normal:{...m.normal}})),bloodParticles:this.blood.reduce((n,s)=>n+s.emitter.activeParticles,0),sparkParticles:this.sparks.reduce((n,s)=>n+s.emitter.activeParticles,0),smokeParticles:this.smoke.reduce((n,s)=>n+s.emitter.activeParticles,0),capacities:{bulletMarks:96,blood:288,sparks:216,smoke:120},gpuParticles:this.renderer.stats.particleCount};}
}
