import { BasicMaterial, CartesianTransform3D, Entity, Mesh3D, createPlane3D, type Scene } from '@haiyue/engine';
import { PointLight } from '@haiyue/engine/lighting';
import { ParticleEmitter3D } from '@haiyue/engine/components';
import type { AssetHandle } from '@haiyue/engine/assets';
import type { GameEngine } from '../../session/GameEngine';
import type { Vec3 } from '../maps/maps';

type Burst={emitter:ParticleEmitter3D;transform:CartesianTransform3D};
type Explosion={at:number;last:number;smoking:boolean;fire:Burst;smoke:Burst;debris:Burst;ring:Entity;transform:CartesianTransform3D;material:BasicMaterial;light:PointLight;lamp:Entity;lightTransform:CartesianTransform3D};

function ringTexture():HTMLCanvasElement {
  const image=document.createElement('canvas');image.width=image.height=128;const c=image.getContext('2d')!;
  const g=c.createRadialGradient(64,64,0,64,64,64);g.addColorStop(0,'rgba(255,255,255,0)');g.addColorStop(.58,'rgba(255,255,255,0)');g.addColorStop(.76,'rgba(255,255,255,.65)');g.addColorStop(.91,'rgba(255,255,255,.22)');g.addColorStop(1,'rgba(255,255,255,0)');c.fillStyle=g;c.fillRect(0,0,128,128);return image;
}

export function plumeTexture(fire:boolean):HTMLCanvasElement {
  const image=document.createElement('canvas');image.width=image.height=128;const c=image.getContext('2d')!,pixels=c.createImageData(128,128);
  for(let y=0;y<128;y++)for(let x=0;x<128;x++){
    const dx=(x-63.5)/64,dy=(y-63.5)/64,angle=Math.atan2(dy,dx),radius=Math.hypot(dx,dy);
    const edge=.86+.055*Math.sin(angle*5)+.035*Math.cos(angle*9),noise=.72+.14*Math.sin(x*.19+y*.11)+.10*Math.cos(y*.23-x*.09);
    const alpha=Math.max(0,1-radius/edge)**(fire?.9:.6)*noise,i=(y*128+x)*4;
    pixels.data[i]=pixels.data[i+1]=pixels.data[i+2]=255;pixels.data[i+3]=Math.round(alpha*255);
  }
  c.putImageData(pixels,0,0);return image;
}

/** Six reusable blasts; the scene's existing particle renderer draws these emitters too. */
export class ExplosionEffects {
  private slots:Explosion[]=[];private cursor=0;private disposed=false;
  private textures:AssetHandle<GPUTexture>[]=[];
  constructor(scene:Scene){
    const plane=createPlane3D();
    const burst=(name:string,emitter:ParticleEmitter3D):Burst=>{const transform=new CartesianTransform3D();scene.add(new Entity(name).addComponent(transform).addComponent(emitter));return {emitter,transform};};
    for(let i=0;i<6;i++){
      const fire=burst('Explosion fire',new ParticleEmitter3D({maxParticles:48,emissionRate:0,burst:0,seed:701+i,lifetime:[.12,.42],speed:[2,6],spread:1.65,direction:[0,1,0],shape:'sphere',shapeRadius:.25,gravity:[0,.4,0],startSize:[.35,.75],endSize:[1.1,1.8],startColor:[1,.62,.12,.95],endColor:[.8,.09,.005,0],blendMode:'additive',radial:false,depthWrite:false}));
      const smoke=burst('Explosion smoke',new ParticleEmitter3D({maxParticles:48,emissionRate:0,burst:0,seed:801+i,lifetime:[1.2,2.6],speed:[.8,2.2],direction:[0,1,0],spread:1.25,shape:'sphere',shapeRadius:.4,gravity:[0,.65,0],startSize:[.45,.85],endSize:[1.9,3.2],startColor:[.28,.25,.21,.6],endColor:[.27,.26,.24,0],rotation:[0,6.28],angularVelocity:[-.5,.5],radial:false,depthWrite:false,sortMode:'back-to-front'}));
      const debris=burst('Explosion fragments',new ParticleEmitter3D({maxParticles:40,emissionRate:0,burst:0,seed:901+i,lifetime:[.35,1.1],speed:[3,9],direction:[0,1,0],spread:1.35,gravity:[0,-13,0],startSize:[.025,.075],endSize:.012,startColor:[.45,.24,.07,1],endColor:[.13,.10,.08,0],rotation:[0,6.28],angularVelocity:[-9,9],radial:false,depthWrite:false}));
      const material=new BasicMaterial({color:[.68,.57,.40,.6],blending:'normal',depthWrite:false,cullMode:'none'}),transform=new CartesianTransform3D();
      const ring=new Entity('Blast dust ring').addComponent(transform).addComponent(new Mesh3D(plane,material));ring.disabled=true;scene.add(ring);
      const light=new PointLight({color:[1,.43,.12],intensity:0,range:11}),lightTransform=new CartesianTransform3D(),lamp=new Entity('Explosion flash light').addComponent(lightTransform).addComponent(light);lamp.disabled=true;scene.add(lamp);
      this.slots.push({at:-Infinity,last:0,smoking:false,fire,smoke,debris,ring,transform,material,light,lamp,lightTransform});
    }
  }
  async load(engine:GameEngine,signal:AbortSignal):Promise<void>{
    const loaded=await Promise.allSettled([ringTexture(),plumeTexture(true),plumeTexture(false)].map((image,i)=>engine.assetManager!.loadTexture(image,{signal,label:`Frontline explosion texture ${i}`})));
    const handles=loaded.filter((r):r is PromiseFulfilledResult<AssetHandle<GPUTexture>>=>r.status==='fulfilled').map(r=>r.value),failure=loaded.find(r=>r.status==='rejected');
    if(this.disposed||signal.aborted||failure){for(const handle of handles)handle.release();if(failure?.status==='rejected')throw failure.reason;return;}this.textures=handles;
    for(const slot of this.slots){slot.material.texture={get texture(){return handles[0]!.value;}};slot.fire.emitter.texture=handles[1]!.value;slot.smoke.emitter.texture=handles[2]!.value;}
  }
  emit(pos:Vec3,time:number):void{
    const slot=this.slots[this.cursor++%this.slots.length]!;slot.at=slot.last=time;slot.smoking=false;
    for(const [burst,count] of [[slot.fire,40],[slot.smoke,0],[slot.debris,32]] as const){burst.transform.setPosition(pos.x,pos.y+.15,pos.z);burst.emitter.restart(true).emit(count).advance(0);}
    slot.transform.setPosition(pos.x,pos.y+.025,pos.z).setRotation(-Math.PI/2,0,0);slot.lightTransform.setPosition(pos.x,pos.y+.6,pos.z);
  }
  update(time:number):void{
    for(const slot of this.slots){
      const age=time-slot.at,dt=Math.max(0,Math.min(.1,time-slot.last));slot.last=time;
      if(!slot.smoking&&age>=.085&&age<2.7){slot.smoke.emitter.emit(32).advance(0);slot.smoking=true;}
      for(const burst of [slot.fire,slot.smoke,slot.debris]){if(age>2.7)burst.emitter.clear();else burst.emitter.advance(dt);}
      slot.ring.disabled=age>=.65;slot.lamp.disabled=age>=.22;
      if(!slot.ring.disabled){const radius=.35+age*12;slot.transform.setScale(radius*2,radius*2,1);slot.material.color=[.68,.57,.4,.6*(1-age/.65)**2];}
      slot.light.intensity=slot.lamp.disabled?0:35*(1-age/.22)**2;
    }
  }
  reset():void{for(const slot of this.slots){slot.at=-Infinity;slot.smoking=false;slot.ring.disabled=slot.lamp.disabled=true;slot.light.intensity=0;for(const burst of [slot.fire,slot.smoke,slot.debris])burst.emitter.clear();}this.cursor=0;}
  dispose():void{if(this.disposed)return;this.disposed=true;this.reset();for(const handle of this.textures)handle.release();this.textures=[];}
  snapshot(){const count=(kind:'fire'|'smoke'|'debris')=>this.slots.reduce((n,s)=>n+s[kind].emitter.activeParticles,0);return {ready:this.textures.length===3,fireParticles:count('fire'),smokeParticles:count('smoke'),debrisParticles:count('debris'),lights:this.slots.filter(s=>!s.lamp.disabled).length,rings:this.slots.filter(s=>!s.ring.disabled).map(s=>({radius:s.transform.scale[0]!/2,pos:Array.from(s.transform.position)})),capacity:{blasts:6,fire:288,smoke:288,debris:240}};}
}
