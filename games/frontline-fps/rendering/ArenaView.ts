import { Camera3D, CartesianTransform3D, DirectionalLight, Entity, EnvironmentLight, Mesh3D, PbrMaterial, createBox3D, createSphere3D, type Scene } from '@haiyue/engine';
import { Transform3D } from '@haiyue/engine/components';
import { createCylinder3D } from '@haiyue/engine/geometry';
import { loadGltfModel, disposeGltfModel, applyGltfAnimationClip, type LoadedGltfModel } from '@haiyue/extensions/gltf';
import { GameEngine } from '../../session/GameEngine';
import { eye, WEAPONS, type Fighter, type Match, type WeaponId } from '../rules/model';
import type { ArenaMap } from '../maps/maps';
import { stoneSurface } from './surfaces';
import { instantiateModel } from './modelInstances';
import { vec3 } from 'wgpu-matrix';
import { SwarmView } from './SwarmView';
import { CHARACTER_IDS, FIGHTER_CHARACTERS } from './characters';
import { buildOutpostScenery } from './OutpostScenery';
import { UtilityEffects } from './UtilityEffects';
import { MAX_GRENADES } from '../rules/utilities';
import { CombatEffects } from './CombatEffects';
import { MUZZLES, collapsePose, sniperRecoil, explosionShake } from './combatVisuals';
import type { CombatEvent } from '../rules/model';
import type { Vec3 } from '../maps/maps';

type Part = { entity:Entity; transform:CartesianTransform3D };
const color = (hex:string):[number,number,number,number] => [parseInt(hex.slice(1,3),16)/255,parseInt(hex.slice(3,5),16)/255,parseInt(hex.slice(5,7),16)/255,1];
export class ArenaView {
  readonly scene:Scene;
  readonly cameraTransform=new CartesianTransform3D();
  readonly camera=new Camera3D({fov:Math.PI/2.6,near:.035,far:180});
  private mapRoot=new Entity('Arena map');
  private actors:{body:Part;pose:Part;character:LoadedGltfModel;animation:string;sample:number;gun:Part;model:Entity|null;flash:Part;weapon:WeaponId}[]=[];
  private gunRig:Part;
  private supportRig:Part;
  private guns=new Map<WeaponId,Entity>();
  private flash:Part;
  private swarm:SwarmView;private sun:DirectionalLight;
  private effects:CombatEffects;private utilities:UtilityEffects;private grenadeBodies:{he:Entity;flash:Entity;smoke:Entity}[]=[];
  private tracerOrigins=new Map<number,Vec3>();
  private renderedTraces:{actor:number;from:Vec3;to:Vec3}[]=[];
  private traces:Part[]=[];
  private grenades:Part[]=[];
  private models:LoadedGltfModel[]=[];
  private characters:LoadedGltfModel[]=[];
  private materials=new Map<string,PbrMaterial>();
  private boxGeometry=createBox3D();
  private sphereGeometry=createSphere3D({radius:.5,widthSegments:12,heightSegments:8});
  private stone=stoneSurface();
  private ice=stoneSurface(true);
  private disposed=false;
  loadedModels=0;
  constructor(readonly engine:GameEngine){
    const camera=new Entity('FPS camera').addComponent(this.camera).addComponent(this.cameraTransform);
    this.scene=engine.createScene({name:'Frontline FPS',camera,view:{clearColor:{r:.52,g:.65,b:.74,a:1}},render3D:{priority:10,renderProfile:'batched',loadOp:'clear'},render2D:false,gui:false});
    this.effects=new CombatEffects(this.scene,engine,camera);this.utilities=new UtilityEffects(this.scene);this.swarm=new SwarmView(this.scene,engine);
    this.sun=new DirectionalLight({direction:[-.6,-1,-.35],intensity:2.7,color:[1,.91,.77],castShadow:true,shadow:{mapSize:1024,extent:42,far:95,bias:.0015}});this.scene.add(new Entity('Sun').addComponent(this.sun));
    this.scene.add(new Entity('Sky fill').addComponent(new EnvironmentLight({intensity:.95,diffuseColor:[.5,.59,.68],specularColor:[.7,.77,.83]})));
    this.scene.add(this.mapRoot);
    this.gunRig=this.group('First person weapon',camera);
    const sleeveGeometry=createCylinder3D({radiusTop:.04,radiusBottom:.065,height:1,radialSegments:16});
    const sleeve=(name:string,parent:Entity,elbow:[number,number,number],hand:[number,number,number])=>{
      const delta=vec3.subtract(hand,elbow),y=vec3.normalize(delta),x=vec3.normalize(vec3.cross(y,[0,0,1])),z=vec3.cross(x,y),mid=vec3.mulScalar(vec3.add(elbow,hand),.5);
      const matrix=new Float32Array([x[0]!,x[1]!,x[2]!,0,delta[0]!,delta[1]!,delta[2]!,0,z[0]!,z[1]!,z[2]!,0,mid[0]!,mid[1]!,mid[2]!,1]);
      parent.addChild(new Entity(name).addComponent(new Transform3D().setMatrix(matrix)).addComponent(new Mesh3D(sleeveGeometry,this.material('#344c54'))));
    };
    this.sphere('Gloved right hand',this.gunRig.entity,[.015,-.10,-.04],[.08,.095,.12],'#293b42');
    sleeve('Right sleeve',this.gunRig.entity,[.10,-.35,.30],[.015,-.10,-.04]);
    this.supportRig=this.group('Support arm rig',this.gunRig.entity);
    this.sphere('Gloved support hand',this.supportRig.entity,[-.02,-.035,-.26],[.09,.075,.13],'#293b42');
    sleeve('Support sleeve',this.supportRig.entity,[-.19,-.32,.14],[-.02,-.035,-.26]);
    this.flash=this.effects.createFlash(this.gunRig.entity);
    for(let i=0;i<48;i++){const tracer=this.box('Shot tracer',undefined,[0,-100,0],[.006,.006,1],'#ffb84b',true);tracer.entity.getComponent(Mesh3D)!.material=this.effects.tracerMaterial;this.traces.push(tracer);}
    for(let i=0;i<MAX_GRENADES;i++)this.grenades.push(this.sphere('HE grenade',undefined,[0,-100,0],[.18,.22,.18],'#57775c'));
    engine.switchScene(this.scene);
  }
  private material(hex:string,emissive=false):PbrMaterial {
    const key=hex+emissive;let value=this.materials.get(key);
    if(!value){const c=color(hex);value=new PbrMaterial({baseColor:c,roughness:.82,metallic:.05,...(emissive?{emissiveFactor:[c[0]*2,c[1]*2,c[2]*2] as [number,number,number]}:{})});this.materials.set(key,value);}return value;
  }
  private group(name:string,parent?:Entity):Part {
    const transform=new CartesianTransform3D(),entity=new Entity(name).addComponent(transform);if(parent)parent.addChild(entity);else this.scene.add(entity);return {entity,transform};
  }
  private box(name:string,parent:Entity|undefined,pos:[number,number,number],scale:[number,number,number],hex:string,emissive=false):Part {
    const part=this.group(name,parent);part.transform.setPosition(...pos).setScale(...scale);part.entity.addComponent(new Mesh3D(this.boxGeometry,this.material(hex,emissive)));return part;
  }
  private sphere(name:string,parent:Entity|undefined,pos:[number,number,number],scale:[number,number,number],hex:string,emissive=false):Part {
    const part=this.group(name,parent);part.transform.setPosition(...pos).setScale(...scale);part.entity.addComponent(new Mesh3D(this.sphereGeometry,this.material(hex,emissive)));return part;
  }
  async load(signal:AbortSignal):Promise<void>{
    await Promise.all([this.effects.load(this.engine,signal),this.utilities.load(this.engine,signal)]);if(this.disposed||signal.aborted)return;
    const ids=['rifle','pistol','sniper','grenade'] as const;
    const sources=[...ids.map(id=>`${id}.glb`),...FIGHTER_CHARACTERS.map(id=>`goldsrc/${id}.glb`)];
    const results=await Promise.allSettled(sources.map(path=>loadGltfModel(new URL(`./assets/models/${path}`,location.href).href,{signal,assetManager:this.engine.assetManager??null})));
    results.forEach((result,i)=>{if(result.status==='fulfilled')(i<4?this.models:this.characters).push(result.value);});
    if(this.disposed||signal.aborted){for(const model of [...this.models,...this.characters])disposeGltfModel(model);this.models=[];this.characters=[];return;}
    const failure=results.find(r=>r.status==='rejected');if(failure?.status==='rejected')throw failure.reason;
    ids.forEach((id,i)=>{const model=(results[i] as PromiseFulfilledResult<LoadedGltfModel>).value;
      if(id==='grenade')return;
      const mount=this.group(`Modern ${id}`,this.gunRig.entity);mount.transform.setScale(.75,.75,.75);mount.entity.addChild(model.root);this.guns.set(id,mount.entity);
    });this.loadedModels=ids.length+CHARACTER_IDS.length;
    for(const character of this.characters)for(const name of ['Idle','Walk','Crouch','CrouchWalk'])if(!character.animationClips.some(c=>c.name===name))throw Error(`HD character animation missing: ${name}`);
    // The original GLB is instanced for world weapons. Geometry/material ownership remains with the loaded templates.
    const canGeometry=createCylinder3D({radiusTop:.10,radiusBottom:.10,height:.34,radialSegments:16});
    for(const part of this.grenades){
      const visual=instantiateModel(this.models[3]!.root);part.entity.removeComponent(Mesh3D);part.entity.addChild(visual);part.transform.setScale(.65,.65,.65);
      const can=(name:string,tint:string,band:string)=>{const body=this.group(name,part.entity);body.entity.addComponent(new Mesh3D(canGeometry,this.material(tint)));this.box('Utility identification band',body.entity,[0,.08,0],[.205,.06,.205],band);this.box('Utility cap and lever',body.entity,[.03,.20,0],[.08,.06,.22],'#3b4547');return body.entity;};
      this.grenadeBodies.push({he:visual,flash:can('Flashbang canister','#d4d6ce','#dd9b45'),smoke:can('Smoke grenade canister','#60735a','#cbd5c1')});
    }
  }
  setMap(map:ArenaMap):void {
    this.effects.reset();this.utilities.reset();this.swarm.reset();this.tracerOrigins.clear();this.renderedTraces=[];
    this.mapRoot.destroy();this.mapRoot=new Entity('Arena map');this.scene.add(this.mapRoot);
    const ice=map.id==='ice-arena';this.engine.clearColor=ice?{r:.28,g:.43,b:.57,a:1}:{r:.52,g:.65,b:.74,a:1};
    if(map.id==='swarm-outpost')this.engine.clearColor={r:.22,g:.14,b:.16,a:1};
    this.sun.color=map.id==='swarm-outpost'?[1,.67,.42]:[1,.91,.77];
    this.scene.renderView.clearColor=this.engine.clearColor;
    if(map.id==='swarm-outpost'){buildOutpostScenery(this.mapRoot,map);return;}
    this.box('Ground',this.mapRoot,[0,-.25,0],[map.width,.5,map.depth],ice?'#bbd6df':'#b6a17e');
    for(const [i,b] of map.blocks.entries()){
      const tone=b.kind==='crate'?'#806442':b.kind==='door'?'#625447':b.kind==='ice'?'#77a5b9':ice?'#6c929f':['#c1aa85','#bba17a','#c8b28f'][i%3]!;
      const wall=this.box(b.kind,this.mapRoot,[b.x,b.y,b.z],[b.w,b.h,b.d],tone);
      if(b.kind==='wall'||b.kind==='ice'||b.kind==='stair'||b.kind==='platform'){
        const key=`surface:${tone}:${b.w}:${b.h}:${b.d}`;let material=this.materials.get(key);
        if(!material){material=new PbrMaterial({baseColor:color(tone),roughness:.94,baseColorTexture:ice?this.ice:this.stone,
          textureMappings:{baseColor:{scale:[Math.max(b.w,b.d)/3,b.h/2]}},samplers:{baseColor:{addressModeU:'repeat',addressModeV:'repeat'}}});this.materials.set(key,material);}
        wall.entity.getComponent(Mesh3D)!.material=material;
      }
      if(b.kind==='stair'){
        this.box('Stair tread edge',this.mapRoot,[b.x,b.y+b.h/2+.008,b.z+b.d/2-.04],[b.w,.016,.08],'#dfcfb0');continue;
      }
      if(b.kind==='platform'){
        this.box('Terrace paving',this.mapRoot,[b.x,b.y+b.h/2+.006,b.z],[b.w,.012,b.d],'#cbb591');
        for(let x=-b.w/2+1;x<b.w/2;x+=1)this.box('Terrace paving joint',this.mapRoot,[b.x+x,b.y+b.h/2+.014,b.z],[.018,.009,b.d],'#9f8968');continue;
      }
      if(b.y-b.h/2>2)continue;
      this.box('Coping',this.mapRoot,[b.x,b.y+b.h/2+.07,b.z],[b.w+.14,.14,b.d+.14],ice?'#d4ebee':'#d7c6a9');
      if(b.kind==='crate'){
        for(const offset of [-.36,.36])this.box('Crate bands',this.mapRoot,[b.x+offset*b.w,b.y,b.z],[.08,b.h+.03,b.d+.03],'#393f3c');
        continue;
      }
      if(b.kind==='door'){
        for(let x=-b.w/2+.15;x<b.w/2;x+=.38)this.box('Door planks',this.mapRoot,[b.x+x,b.y,b.z-.52],[.025,b.h,.04],'#99876b');
        this.box('Door brace',this.mapRoot,[b.x,b.y+.55,b.z-.55],[b.w,.13,.07],'#393f3c');continue;
      }
      if(b.kind==='ice'){
        for(let row=1;row<4;row++)this.box('Frost seam',this.mapRoot,[b.x,row*.8,b.z],[b.w+.02,.025,b.d+.02],'#b9d8de');continue;
      }
      this.box('Wall footing',this.mapRoot,[b.x,.2,b.z],[b.w+.06,.4,b.d+.06],ice?'#517587':'#9b8869');
      if(b.h>4&&Math.min(b.w,b.d)>2){
        const face=b.w>b.d;
        const count=Math.min(5,Math.floor((face?b.w:b.d)/3));
        for(let n=0;n<count;n++){
          const offset=(n-(count-1)/2)*2.7;
          for(const side of [-1,1]){
            const x=b.x+(face?offset:side*(b.w/2+.015)),z=b.z+(face?side*(b.d/2+.015):offset);
            this.box('Recessed window',this.mapRoot,[x,3.7,z],face?[.9,1.1,.04]:[.04,1.1,.9],'#454f4e');
            this.box('Window sill',this.mapRoot,[x,3.15,z],face?[1.1,.12,.2]:[.2,.12,1.1],'#ddc9a0');
          }
        }
      }
    }
    // Original paving, route markings and distant roof silhouettes.
    for(let z=-map.depth/2+2;z<map.depth/2;z+=4)this.box('Paving joint',this.mapRoot,[0,.005,z],[map.width,.012,.025],ice?'#92b6c5':'#aa987c');
    for(let x=-map.width/2+2;x<map.width/2;x+=4)this.box('Paving joint',this.mapRoot,[x,.008,0],[.025,.012,map.depth],ice?'#92b6c5':'#aa987c');
    for(const team of [0,1] as const)for(const spawn of map.spawns[team])this.box('Spawn marking',this.mapRoot,[spawn.x,.025,spawn.z],[1,.025,.12],team===0?'#7be0e7':'#f2bb6c',true);
    if(!ice){
      for(const [x,z] of [[27,-21],[-29,-23]] as const){
        const c=x>0?'#d59a56':'#83b8b5';
        const y=x>0?1.83:.03;for(const s of [-1,1]){this.box('Site perimeter',this.mapRoot,[x+s*3,y,z],[.08,.04,6],c);this.box('Site perimeter',this.mapRoot,[x,y,z+s*3],[6,.04,.08],c);}
      }
      for(let i=0;i<7;i++){
        this.box('Skyline tower',this.mapRoot,[-40+i*13,4+i%3,-38],[7,8+i%3*2,5],'#a5947c');
        this.box('Tower coping',this.mapRoot,[-40+i*13,8+i%3*2+.12,-38],[7.3,.3,5.3],'#d0bfa1');
      }
    }
  }
  setFighters(fighters:Fighter[]):void {
    for(const actor of this.actors){actor.character.root.parent?.removeChild(actor.character.root);actor.body.entity.destroy();}this.actors=[];
    for(const p of fighters){
      const body=this.group(p.name),pose=this.group('Animated hips',body.entity),character=this.characters[p.id]!;
      const frame=this.group(`CS HD ${FIGHTER_CHARACTERS[p.id]}`,pose.entity);frame.transform.setPosition(0,-.82,0);frame.entity.addChild(character.root);
      this.box('Team patch',pose.entity,[.15,.48,-.14],[.08,.08,.025],p.team===0?'#74bdff':'#ff8c7b',true);
      const gun=this.group('World weapon',pose.entity);gun.transform.setPosition(.13,.44,-.32).setScale(.85,.85,.85);
      const template=this.models[p.weapon==='rifle'?0:p.weapon==='pistol'?1:2],model=template?instantiateModel(template.root):null;if(model)gun.entity.addChild(model);
      const flash=this.effects.createFlash(gun.entity);this.actors.push({body,pose,character,animation:'',sample:-1,gun,model,flash,weapon:p.weapon});
    }
  }
  sync(m:Match,viewId:number):void {
    const player=m.fighters[viewId]??m.fighters[0]!,from=eye(player),kick=sniperRecoil(player.alive&&player.weapon==='sniper'?WEAPONS.sniper.interval-player.cooldown:-1);
    const recoil=kick.pitch||(player.alive&&player.weapon!=='sniper'&&player.muzzle>0?.008:0);
    const shake=explosionShake(m.blasts,from,m.time);
    this.cameraTransform.setPosition(from.x,from.y+(player.alive?0:.8)+shake.height,from.z).setRotation(player.pitch+recoil+shake.pitch,player.yaw+shake.yaw,shake.roll);
    this.camera.fov=player.aiming?(player.weapon==='sniper'?.4:.83):Math.PI/2.6;
    for(const p of m.fighters){
      const a=this.actors[p.id];if(!a)continue;
      if(a.weapon!==p.weapon){
        a.model?.destroy();const model=this.models[p.weapon==='rifle'?0:p.weapon==='pistol'?1:2];a.model=model?instantiateModel(model.root):null;if(a.model)a.gun.entity.addChild(a.model);a.weapon=p.weapon;
      }
      const death=collapsePose(p),floor=m.map.blocks.filter(b=>b.solid&&b.y+b.h/2<=p.pos.y+.08&&Math.abs(p.pos.x-b.x)<b.w/2&&Math.abs(p.pos.z-b.z)<b.d/2).reduce((y,b)=>Math.max(y,b.y+b.h/2),0);
      a.body.entity.disabled=p.id===viewId;
      a.body.transform.setPosition(p.pos.x,p.alive?p.pos.y:Math.max(floor,p.pos.y+p.vy*death.age-9*death.age**2),p.pos.z).setRotation(0,p.yaw,0);
      a.pose.transform.setPosition(0,death.hip,0).setRotation(death.pitch,0,death.roll);
      const animation=!p.alive?'Idle':p.crouch?(p.moving?'CrouchWalk':'Crouch'):p.moving?'Walk':'Idle',sample=p.alive&&p.moving?Math.floor(m.time*30)/30:0;
      if(a.animation!==animation||a.sample!==sample){applyGltfAnimationClip(a.character.animationClips.find(c=>c.name===animation)!,sample);a.animation=animation;a.sample=sample;}
      a.gun.transform.setPosition(.13,.44-(p.alive&&p.crouch?.49:0),-.32).setRotation(p.alive?p.pitch:-death.fall*.3,0,0);
      a.flash.transform.setPosition(...MUZZLES[p.weapon]);this.effects.flash(a.flash,p.alive?p.muzzle:0,p.weapon,p.ammo[p.weapon].clip);
    }
    this.gunRig.entity.disabled=!player.alive||(player.weapon==='sniper'&&player.aiming);
    const bob=player.moving?Math.sin(m.time*11)*.014:Math.sin(m.time*2)*.003;
    const reload=player.reload>0?Math.sin((1-player.reload/WEAPONS[player.weapon].reload)*Math.PI):0;
    this.supportRig.transform.setPosition(player.weapon==='pistol'?.045:0,player.weapon==='pistol'?-.075:0,player.weapon==='pistol'?.21:0);
    this.gunRig.transform.setPosition(player.aiming?.015:.26,-.25+bob-reload*.35-(player.switching>0?.25:0),(player.weapon==='sniper'?-.80:-.64)+player.muzzle*.7+kick.back)
      .setRotation(-reload*.6+kick.barrel,0,reload*.45+kick.roll);
    for(const [id,gun] of this.guns)gun.disabled=id!==player.weapon;
    const muzzle=MUZZLES[player.weapon];this.flash.transform.setPosition(muzzle[0]*.75,muzzle[1]*.75,muzzle[2]*.75);this.effects.flash(this.flash,player.muzzle,player.weapon,player.ammo[player.weapon].clip);
    this.renderedTraces=[];const liveIds=new Set(m.traces.map(t=>t.id));for(const id of this.tracerOrigins.keys())if(!liveIds.has(id))this.tracerOrigins.delete(id);
    this.traces.forEach((part,i)=>{
      const t=m.traces[i];part.entity.disabled=!t;if(!t)return;
      let origin=this.tracerOrigins.get(t.id);if(!origin){const shooter=m.fighters[t.actor];origin=shooter?this.muzzlePosition(shooter,viewId,t.weapon):t.from;this.tracerOrigins.set(t.id,origin);}
      const dx=t.to.x-origin.x,dy=t.to.y-origin.y,dz=t.to.z-origin.z,length=Math.hypot(dx,dy,dz),head=Math.min(length,3+t.age*800),tail=Math.max(0,head-7),mid=(head+tail)/2/Math.max(length,.001);
      part.transform.setPosition(origin.x+dx*mid,origin.y+dy*mid,origin.z+dz*mid).setRotation(-Math.atan2(dy,Math.hypot(dx,dz)),Math.atan2(dx,dz),0).setScale(.006,.006,Math.max(.001,head-tail));
      this.renderedTraces.push({actor:t.actor,from:{...origin},to:{...t.to}});
    });
    this.grenades.forEach((part,i)=>{const g=m.grenades[i];part.entity.disabled=!g;if(g){part.transform.setPosition(g.pos.x,g.pos.y,g.pos.z).setRotation(m.time*7,m.time*5,0);const bodies=this.grenadeBodies[i]!;for(const kind of ['he','flash','smoke'] as const)bodies[kind].disabled=kind!==(g.kind??'he');}});
    this.effects.update(m.time);this.utilities.sync(m,this.cameraTransform.rotation[0]!,this.cameraTransform.rotation[1]!);this.swarm.sync(m,viewId);
  }
  private muzzlePosition(p:Fighter,viewId:number,weapon:WeaponId):Vec3 {
    let point:Float32Array;const muzzle=MUZZLES[weapon];
    if(p.id===viewId){point=vec3.transformMat4(muzzle.map(n=>n*.75),this.gunRig.transform.localMatrix);point=vec3.transformMat4(point,this.cameraTransform.localMatrix);}
    else{const a=this.actors[p.id]!;point=vec3.transformMat4(muzzle,a.gun.transform.localMatrix);point=vec3.transformMat4(point,a.pose.transform.localMatrix);point=vec3.transformMat4(point,a.body.transform.localMatrix);}
    return {x:point[0]!,y:point[1]!,z:point[2]!};
  }
  get swarmReady(){return this.swarm.ready;}
  async loadSwarm(signal:AbortSignal):Promise<void>{await this.swarm.load(signal);if(this.swarm.ready)this.loadedModels=4+CHARACTER_IDS.length+2;}
  combat(event:CombatEvent,time:number):void {this.effects.receive(event,time);this.utilities.receive(event,time);}
  get combatVisuals(){return {...this.effects.snapshot(),utilities:this.utilities.snapshot(),swarm:this.swarm.snapshot(),tracers:this.renderedTraces,firstPersonFlash:!this.gunRig.entity.disabled&&!this.flash.entity.disabled,firstPersonWeaponVisible:!this.gunRig.entity.disabled,camera:{pitch:this.cameraTransform.rotation[0],yaw:this.cameraTransform.rotation[1],fov:this.camera.fov},weaponPose:{position:Array.from(this.gunRig.transform.position),rotation:Array.from(this.gunRig.transform.rotation)},worldFlashes:this.actors.filter(a=>!a.flash.entity.disabled&&!a.body.entity.disabled).length,corpses:this.actors.filter(a=>!a.body.entity.disabled&&a.pose.transform.rotation[0]!>.01).map(a=>({name:a.body.entity.name,rotation:Array.from(a.pose.transform.rotation),hip:a.pose.transform.position[1]}))};}
  dispose():void {
    if(this.disposed)return;this.disposed=true;this.scene.destroy();
    for(const model of [...this.models,...this.characters])disposeGltfModel(model);this.models=[];this.characters=[];
    // Scene render systems own GPU caches; geometry/material values are plain CPU resources.
    this.effects.dispose();this.utilities.dispose();this.swarm.dispose();this.grenadeBodies=[];this.tracerOrigins.clear();this.materials.clear();this.guns.clear();this.actors=[];this.traces=[];this.grenades=[];
  }
  get modelInstances(){
    const count=(e:Entity):number=>Number(!!e.getComponent(Mesh3D))+e.children.reduce((n,c)=>n+count(c),0);
    return {viewMeshes:[...this.guns.values()].map(count),worldMeshes:this.actors.map(a=>count(a.gun.entity)),grenadeMeshes:count(this.grenades[0]!.entity),characterMeshes:this.actors.map(a=>count(a.character.root)),characters:this.characters.length,characterModels:[...FIGHTER_CHARACTERS],animations:this.actors.map(a=>a.animation)};
  }
}
