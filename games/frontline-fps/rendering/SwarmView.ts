import { CartesianTransform3D, Entity, Mesh3D, PbrMaterial, createSphere3D, type Scene } from '@haiyue/engine';
import { loadGltfModel, disposeGltfModel, applyGltfAnimationClip, type LoadedGltfModel } from '@haiyue/extensions/gltf';
import type { GameEngine } from '../../session/GameEngine';
import type { Match } from '../rules/model';
import { MAX_SWARM_ENEMIES, MAX_SWARM_ELITES } from '../rules/swarm';

type Slot={elite:boolean;model:LoadedGltfModel;root:Entity;transform:CartesianTransform3D;weak:Entity|null;id:number;clip:string;sample:number};
export class SwarmView {
  private slots:Slot[]=[];private pending:Promise<void>|null=null;private disposed=false;
  ready=false;
  constructor(private scene:Scene,private engine:GameEngine){}
  load(signal:AbortSignal):Promise<void>{
    if(this.pending)return this.pending;
    this.pending=this.populate(signal);return this.pending;
  }
  private async populate(signal:AbortSignal):Promise<void>{
    let cursor=0;const geometry=createSphere3D({radius:.5,widthSegments:12,heightSegments:8});
    const weakMaterial=new PbrMaterial({baseColor:[1,.35,.025,1],emissiveFactor:[4,1,.04],roughness:.32});
    await Promise.all(Array.from({length:4},async()=>{
      while(cursor<MAX_SWARM_ENEMIES){
        const i=cursor++,elite=i>=MAX_SWARM_ENEMIES-MAX_SWARM_ELITES;
        const model=await loadGltfModel(new URL(`./assets/models/swarm-${elite?'scorpion':'spider'}.glb`,location.href).href,{signal,assetManager:this.engine.assetManager??null});
        if(this.disposed||signal.aborted){disposeGltfModel(model);return;}
        for(const name of ['Idle','Walk','Attack','Death'])if(!model.animationClips.some(c=>c.name===name))throw Error(`Swarm model missing ${name}`);
        const transform=new CartesianTransform3D(),root=new Entity(elite?'Armored scorpion':'Swarm crawler').addComponent(transform);root.disabled=true;root.addChild(model.root);
        let weak:Entity|null=null;
        if(elite){weak=new Entity('Elite exposed weak sac').addComponent(new CartesianTransform3D().setPosition(0,1.85,.25).setScale(.72,.72,.72)).addComponent(new Mesh3D(geometry,weakMaterial));root.addChild(weak);}
        this.scene.add(root);this.slots.push({elite,model,root,transform,weak,id:-1,clip:'',sample:-1});
      }
    }));
    if(!this.disposed&&!signal.aborted)this.ready=true;
  }
  sync(m:Match,viewId:number):void {
    if(!m.swarm){this.reset();return;}
    const ids=new Set(m.swarm.enemies.map(e=>e.id));for(const slot of this.slots)if(!ids.has(slot.id)){slot.id=-1;slot.root.disabled=true;}
    const player=m.fighters[viewId]!;
    for(const e of m.swarm.enemies){
      const slot=this.slots.find(s=>s.id===e.id)??this.slots.find(s=>s.id===-1&&s.elite===(e.kind==='elite'));if(!slot)continue;
      if(slot.id!==e.id){slot.clip='';slot.sample=-1;}slot.id=e.id;slot.root.disabled=false;
      const dying=e.hp<=0,clip=dying?'Death':e.stun>0?'Idle':e.attack>.55?'Attack':'Walk',distance=Math.hypot(e.pos.x-player.pos.x,e.pos.z-player.pos.z);
      const seconds=dying?e.death:clip==='Attack'?(e.kind==='elite'?1.3:1)-e.attack:m.time*(e.kind==='runner'?1.35:1)+e.id*.17;
      const rate=distance>30?8:20,sample=Math.floor(Math.max(0,seconds)*rate)/rate;
      if(slot.clip!==clip||slot.sample!==sample){const animation=slot.model.animationClips.find(c=>c.name===clip)!;applyGltfAnimationClip(animation,clip==='Walk'||clip==='Idle'?sample%Math.max(.001,animation.duration):Math.min(sample,animation.duration));slot.clip=clip;slot.sample=sample;}
      const grow=Math.min(1,.25+e.age*2),sink=dying&&e.death>1.4?-(e.death-1.4)*.6:0;
      slot.transform.setPosition(e.pos.x,e.pos.y+sink,e.pos.z).setRotation(0,e.yaw,0).setScale(grow,grow,grow);if(slot.weak)slot.weak.disabled=dying;
    }
  }
  reset():void{for(const slot of this.slots){slot.root.disabled=true;slot.id=-1;}}
  dispose():void{if(this.disposed)return;this.disposed=true;this.ready=false;for(const slot of this.slots){slot.root.destroy();disposeGltfModel(slot.model);}this.slots=[];}
  snapshot(){return {ready:this.ready,loaded:this.slots.length,active:this.slots.filter(s=>!s.root.disabled).length,elite:this.slots.filter(s=>!s.root.disabled&&s.elite).length,capacity:MAX_SWARM_ENEMIES,animations:[...new Set(this.slots.filter(s=>!s.root.disabled).map(s=>s.clip))]};}
}
