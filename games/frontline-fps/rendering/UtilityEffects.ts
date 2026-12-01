import { BasicMaterial, CartesianTransform3D, Entity, Mesh3D, createPlane3D, type Scene } from '@haiyue/engine';
import type { AssetHandle } from '@haiyue/engine/assets';
import type { GameEngine } from '../../session/GameEngine';
import type { CombatEvent, Match } from '../rules/model';
import { MAX_SMOKES, smokeOpacity, smokeRadius } from '../rules/utilities';
import { plumeTexture } from './ExplosionEffects';

type Sprite={entity:Entity;transform:CartesianTransform3D};
/** Authoritative cloud ages also reconstruct persistent smoke for reconnects and late joiners. */
export class UtilityEffects {
  private clouds:{sprites:Sprite[];material:BasicMaterial}[]=[];
  private flashes:{sprite:Sprite;material:BasicMaterial;at:number}[]=[];
  private cursor=0;private disposed=false;
  private texture:AssetHandle<GPUTexture>|null=null;
  constructor(scene:Scene){
    const geometry=createPlane3D();
    const sprite=(name:string,material:BasicMaterial):Sprite=>{
      const transform=new CartesianTransform3D(),entity=new Entity(name).addComponent(transform).addComponent(new Mesh3D(geometry,material));
      entity.disabled=true;scene.add(entity);return {entity,transform};
    };
    for(let i=0;i<MAX_SMOKES;i++){
      const material=new BasicMaterial({color:[.62,.65,.67,0],blending:'normal',depthWrite:false,cullMode:'none'});
      this.clouds.push({material,sprites:Array.from({length:48},()=>sprite('Tactical smoke',material))});
    }
    for(let i=0;i<6;i++){
      const material=new BasicMaterial({color:[1,1,.94,0],blending:'additive',depthWrite:false,cullMode:'none'});
      this.flashes.push({material,sprite:sprite('Flashbang burst',material),at:-Infinity});
    }
  }
  async load(engine:GameEngine,signal:AbortSignal):Promise<void>{
    const handle=await engine.assetManager!.loadTexture(plumeTexture(false),{signal,label:'Frontline tactical smoke'});
    if(this.disposed||signal.aborted){handle.release();return;}this.texture=handle;
    for(const slot of [...this.clouds,...this.flashes])slot.material.texture={get texture(){return handle.value;}};
  }
  receive(event:CombatEvent,time:number):void{
    if(event.kind!=='flashbang')return;
    const slot=this.flashes[this.cursor++%this.flashes.length]!;slot.at=time;slot.sprite.transform.setPosition(event.pos.x,event.pos.y,event.pos.z);
  }
  sync(m:Match,pitch:number,yaw:number):void{
    for(let i=0;i<this.clouds.length;i++){
      const slot=this.clouds[i]!,cloud=m.smokes[i],opacity=cloud?smokeOpacity(cloud):0;
      slot.material.color=[.62,.65,.67,opacity*.8];
      slot.sprites.forEach((sprite,j)=>{
        sprite.entity.disabled=!cloud||opacity<.001;if(!cloud||opacity<.001)return;
        const radius=smokeRadius(cloud),y=1-2*(j+.5)/slot.sprites.length,ring=Math.sqrt(1-y*y),angle=j*2.399963+cloud.id*.7+m.time*.045,layer=.2+(j%3)*.2;
        sprite.transform.setPosition(cloud.pos.x+Math.cos(angle)*ring*radius*layer,cloud.pos.y+1.25+y*radius*.65*layer,cloud.pos.z+Math.sin(angle)*ring*radius*layer)
          .setRotation(pitch,yaw,j*.8).setScale(radius*1.05,radius*.9,1);
      });
    }
    for(const slot of this.flashes){const age=m.time-slot.at;slot.sprite.entity.disabled=age<0||age>.16;if(slot.sprite.entity.disabled)continue;slot.material.color=[1,1,.94,1-age/.16];slot.sprite.transform.setRotation(pitch,yaw,0).setScale(.4+age*5,.4+age*5,1);}
  }
  reset():void{for(const slot of this.clouds)for(const sprite of slot.sprites)sprite.entity.disabled=true;for(const slot of this.flashes){slot.at=-Infinity;slot.sprite.entity.disabled=true;}this.cursor=0;}
  dispose():void{if(this.disposed)return;this.disposed=true;this.reset();this.texture?.release();this.texture=null;}
  snapshot(){return {ready:!!this.texture,clouds:this.clouds.filter(s=>!s.sprites[0]!.entity.disabled).length,sprites:this.clouds.reduce((n,s)=>n+s.sprites.filter(p=>!p.entity.disabled).length,0),flashes:this.flashes.filter(s=>!s.sprite.entity.disabled).length,capacity:MAX_SMOKES};}
}
