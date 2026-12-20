import { type Entity } from '@haiyue/engine';
import { Transform3D } from '@haiyue/engine/components';
import { applyGltfAnimationClip, type GltfAnimationClip, type LoadedGltfModel } from '@haiyue/extensions/gltf';
import { mat4, quat, vec3 } from 'wgpu-matrix';
import { WEAPONS, type Fighter, type WeaponId } from '../rules/model';

type Target=GltfAnimationClip['channels'][number]['target'];
type Arm={upper:Target;lower:Target;hand:Target;wrist:Target|undefined};
type Point=readonly number[]|Float32Array;
const PALM=[2.5,-.4,0]; // Native GoldSrc bone units, from wrist to palm centre.
export const WORLD_GRIPS:Record<WeaponId,{scale:number;right:Point;left:Point}>={
  rifle:{scale:.9,right:[.025,-.06,.085],left:[-.028,-.005,-.29]},
  sniper:{scale:.86,right:[.025,-.065,.18],left:[-.026,-.005,-.22]},
  pistol:{scale:1,right:[.021,-.045,.045],left:[-.037,-.051,.037]},
};
const SUPPORT_HAND:Record<WeaponId,{forward:Point;roll:number;elbowOffset:Point;thumb:Point}>={
  rifle:{forward:[.65,.44,-.62],roll:0,elbowOffset:[-.11,0,.085],thumb:[-.024,.036,-.302]},
  sniper:{forward:[.66,.40,-.64],roll:0,elbowOffset:[-.11,0,.085],thumb:[-.024,.028,-.234]},
  pistol:{forward:[.42,.36,-.83],roll:.48,elbowOffset:[-.045,.04,.20],thumb:[-.026,.008,.039]},
};
const unit=(v:Point)=>vec3.normalize(v),sub=(a:Point,b:Point)=>vec3.subtract(a,b);
const position=(m:Float32Array)=>vec3.getTranslation(m);
const rotation=(m:Float32Array)=>{const scale=mat4.getScaling(m);return quat.normalize(quat.fromMat(mat4.scale(m,[1/scale[0]!,1/scale[1]!,1/scale[2]!])));};
const layer=(source:GltfAnimationClip,accept:(target:Target)=>boolean):GltfAnimationClip=>({...source,channels:source.channels.filter(c=>accept(c.target)),stateCache:new Map(),activeStates:[]});

/** GoldSrc gait clips contain reference arms: sample legs and armed upper body separately. */
export class CharacterPose {
  private model:LoadedGltfModel;
  readonly weaponMatrix=mat4.identity();
  private targets=new Map<string,Target>();
  private legs=new Map<string,GltfAnimationClip>();
  private upper=new Map<string,GltfAnimationClip>();
  private arms:{right:Arm;left:Arm};
  private supportThumb?:{base:Target;tip:Target};
  private reference:{right:Float32Array;left:Float32Array};
  private corrections:GltfAnimationClip;
  private outputs=new Map<Target,{translation:Float32Array;rotation:Float32Array;scale:Float32Array}>();
  private key='';private state={locomotion:'Idle',holding:'RifleAim',weapon:'rifle' as WeaponId,reloading:false,rightError:0,leftError:0,rightPalm:[0,0,0],leftPalm:[0,0,0],rightAnchor:[0,0,0],leftAnchor:[0,0,0]};
  constructor(model:LoadedGltfModel){
    this.model=model;
    for(const clip of model.animationClips)for(const channel of clip.channels)this.targets.set(channel.target.entity.name,channel.target);
    const spine=this.required('Bip01 Spine').entity,upperNodes=new Set<Entity>();
    const visit=(e:Entity)=>{upperNodes.add(e);e.children.forEach(visit);};visit(spine);
    for(const name of ['Idle','Walk','Crouch','CrouchWalk'])this.legs.set(name,layer(this.clip(name),t=>!upperNodes.has(t.entity)));
    for(const name of ['RifleAim','RifleFire','RifleReload'])this.upper.set(name,layer(this.clip(name),t=>upperNodes.has(t.entity)));
    const arm=(side:string):Arm=>({upper:this.required(`Bip01 ${side} UpperArm`),lower:this.required(`Bip01 ${side} Forearm`),hand:this.required(`Bip01 ${side} Hand`),wrist:this.targets.get(`-- ${side} wrist`)});
    this.arms={right:arm('R'),left:arm('L')};
    const thumbBase=this.targets.get('Bip01 L Finger0'),thumbTip=this.targets.get('Bip01 L Finger01');
    if(thumbBase&&thumbTip)this.supportThumb={base:thumbBase,tip:thumbTip};
    const source=this.clip('RifleAim');this.corrections={...source,name:'Weapon grip IK',duration:1,channels:[],stateCache:new Map(),activeStates:[]};
    const armTargets=Object.values(this.arms).flatMap(a=>[a.upper,a.lower,a.hand,...(a.wrist?[a.wrist]:[])]);
    if(this.supportThumb)armTargets.push(this.supportThumb.base);
    for(const target of armTargets){
      const outputs={translation:new Float32Array(3),rotation:new Float32Array(4),scale:new Float32Array(3)};this.outputs.set(target,outputs);
      for(const path of ['translation','rotation','scale'] as const){const size=path==='rotation'?4:3;this.corrections.channels.push({target,path,interpolation:'LINEAR',valueSize:size,input:new Float32Array([0]),output:outputs[path],sampleA:new Float32Array(size),sampleB:new Float32Array(size),sampleOut:new Float32Array(size),quatScratch:new Float32Array(4)});}
    }
    applyGltfAnimationClip(this.legs.get('Idle')!,0);applyGltfAnimationClip(this.upper.get('RifleAim')!,0);
    this.reference={right:rotation(this.matrix(this.arms.right.hand.entity)),left:rotation(this.matrix(this.arms.left.hand.entity))};
  }
  private clip(name:string){const clip=this.model.animationClips.find(c=>c.name===name);if(!clip)throw Error(`Character pose missing ${name}`);return clip;}
  private required(name:string){const target=this.targets.get(name);if(!target)throw Error(`Character skeleton missing ${name}`);return target;}
  /** Model-local matrices exclude player position, hip collapse and external world scale. */
  private matrix(entity:Entity|null):Float32Array{
    let result=mat4.identity();for(let e=entity;e&&e!==this.model.root;e=e.parent){const t=e.getComponent(Transform3D);if(t)result=mat4.multiply(t.localMatrix,result);}return result;
  }
  private palm(arm:Arm){return vec3.transformMat4(PALM,this.matrix(arm.hand.entity));}
  private preserve(target:Target){const output=this.outputs.get(target)!;const local=target.transform.localMatrix;output.translation.set(position(local));output.rotation.set(rotation(local));output.scale.set(mat4.getScaling(local));}
  private curlSupportThumb(palm:Point,handRotation:Float32Array,weaponPoint:Point):void{
    if(!this.supportThumb)return;
    const {base,tip}=this.supportThumb;
    const handScale=mat4.getScaling(this.matrix(this.arms.left.hand.entity));
    const contact=vec3.transformMat4(weaponPoint,this.weaponMatrix);
    const localContact=vec3.add(PALM,vec3.divide(vec3.transformQuat(sub(contact,palm),quat.inverse(handRotation)),handScale));
    const baseMatrix=base.transform.localMatrix;
    const rest=vec3.transformMat4Upper3x3(position(tip.transform.localMatrix),baseMatrix);
    const desired=sub(localContact,position(baseMatrix));
    const turn=quat.rotationTo(unit(rest),unit(desired));
    const angle=vec3.angle(rest,desired);
    const curl=quat.slerp(quat.identity(),turn,Math.min(1,(Math.PI/3)/Math.max(angle,.001)));
    this.outputs.get(base)!.rotation.set(quat.multiply(curl,rotation(baseMatrix)));
  }
  /** Two-bone reach retains the source elbow bend and finger curls. */
  private reach(arm:Arm,palmTarget:Point,handRotation:Float32Array,elbowOffset?:Point):void{
    const upper=this.matrix(arm.upper.entity),lower=this.matrix(arm.lower.entity),hand=this.matrix(arm.hand.entity);
    const a=position(upper),b=position(lower),c=position(hand),scale=mat4.getScaling(hand);
    const offset=vec3.transformQuat(vec3.multiply(PALM,scale),handRotation),target=sub(palmTarget,offset);
    const ab=sub(b,a),bc=sub(c,b),length1=vec3.length(ab),length2=vec3.length(bc),toward=sub(target,a),distance=Math.min(length1+length2-.0001,Math.max(Math.abs(length1-length2)+.0001,vec3.length(toward))),forward=unit(toward);
    const pole=elbowOffset?vec3.add(ab,elbowOffset):ab;
    let bend=vec3.subtract(pole,vec3.mulScalar(forward,vec3.dot(pole,forward)));
    if(vec3.length(bend)<.0001)bend=vec3.cross(forward,Math.abs(forward[1]!)<.9?[0,1,0]:[1,0,0]);bend=unit(bend);
    const along=(length1*length1+distance*distance-length2*length2)/(2*distance),height=Math.sqrt(Math.max(0,length1*length1-along*along));
    const elbow=vec3.add(a,vec3.add(vec3.mulScalar(forward,along),vec3.mulScalar(bend,height))),end=vec3.add(a,vec3.mulScalar(forward,distance));
    const upperDelta=quat.rotationTo(unit(ab),unit(sub(elbow,a))),lowerDelta=quat.rotationTo(unit(vec3.transformQuat(bc,upperDelta)),unit(sub(end,elbow))),chainDelta=quat.multiply(lowerDelta,upperDelta);
    const upperGlobal=quat.multiply(upperDelta,rotation(upper)),lowerGlobal=quat.multiply(chainDelta,rotation(lower));
    this.outputs.get(arm.upper)!.rotation.set(quat.multiply(quat.inverse(rotation(this.matrix(arm.upper.entity.parent))),upperGlobal));
    this.outputs.get(arm.lower)!.rotation.set(quat.multiply(quat.inverse(quat.multiply(upperDelta,rotation(this.matrix(arm.lower.entity.parent)))),lowerGlobal));
    this.outputs.get(arm.hand)!.rotation.set(quat.multiply(quat.inverse(quat.multiply(chainDelta,rotation(this.matrix(arm.hand.entity.parent)))),handRotation));
    if(arm.wrist){
      const oldHandGlobal=quat.multiply(chainDelta,rotation(hand)),correction=quat.multiply(handRotation,quat.inverse(oldHandGlobal));
      // The cuff follows the forearm while the small wrist joint shares the hand's bend.
      const wristCorrection=quat.slerp(quat.identity(),correction,.5);
      const wristGlobal=quat.multiply(wristCorrection,quat.multiply(chainDelta,rotation(this.matrix(arm.wrist.entity))));
      this.outputs.get(arm.wrist)!.rotation.set(quat.multiply(quat.inverse(quat.multiply(chainDelta,rotation(this.matrix(arm.wrist.entity.parent)))),wristGlobal));
    }
  }
  update(p:Pick<Fighter,'alive'|'moving'|'crouch'|'weapon'|'pitch'|'reload'|'muzzle'>,time:number):void{
    const locomotion=!p.alive?'Idle':p.crouch?(p.moving?'CrouchWalk':'Crouch'):p.moving?'Walk':'Idle',reloading=p.alive&&p.reload>0,holding=reloading?'RifleReload':p.alive&&p.muzzle>0?'RifleFire':'RifleAim';
    const frame=Math.floor(time*30)/30,pitch=p.alive?p.pitch:0,key=`${locomotion}/${holding}/${p.weapon}/${frame}/${Math.round(pitch*1000)}/${Math.round(p.reload*30)}/${Math.round(p.muzzle*30)}`;if(this.key===key)return;this.key=key;
    applyGltfAnimationClip(this.legs.get(locomotion)!,p.alive?frame:0);
    const clip=this.upper.get(holding)!,phase=reloading?(1-p.reload/WEAPONS[p.weapon].reload)*clip.duration:holding==='RifleFire'?(1-p.muzzle/.07)*clip.duration*.5:0;
    applyGltfAnimationClip(clip,Math.max(0,Math.min(phase,Math.max(0,clip.duration-.00001))));
    for(const target of this.outputs.keys())this.preserve(target);
    const profile=WORLD_GRIPS[p.weapon],rightPalm=this.palm(this.arms.right),pitchRotation=quat.fromMat(mat4.rotationX(pitch));
    const gunRotation=reloading?quat.multiply(pitchRotation,quat.multiply(rotation(this.matrix(this.arms.right.hand.entity)),quat.inverse(this.reference.right))):pitchRotation;
    if(!reloading){
      // A forward hold gives the support elbow room beside the crouched torso.
      const reach=p.weapon==='pistol'?.14:p.crouch?.055:0;
      vec3.add(rightPalm,vec3.transformQuat([0,0,-reach],pitchRotation),rightPalm);
    }
    mat4.scale(mat4.fromQuat(gunRotation),[profile.scale,profile.scale,profile.scale],this.weaponMatrix);
    mat4.setTranslation(this.weaponMatrix,sub(rightPalm,vec3.transformMat4Upper3x3(profile.right,this.weaponMatrix)),this.weaponMatrix);
    const rightAnchor=vec3.transformMat4(profile.right,this.weaponMatrix),leftAnchor=vec3.transformMat4(profile.left,this.weaponMatrix);
    this.reach(this.arms.right,rightAnchor,quat.multiply(gunRotation,this.reference.right));
    if(!reloading){
      const support=SUPPORT_HAND[p.weapon];
      const referenceForward=vec3.transformQuat([1,0,0],this.reference.left);
      const direction=p.crouch&&p.weapon!=='pistol'?[.48,.67,-.57]:support.forward;
      const swing=quat.rotationTo(referenceForward,unit(direction));
      const leftRotation=quat.multiply(quat.multiply(swing,this.reference.left),quat.fromAxisAngle([1,0,0],support.roll));
      const handRotation=quat.multiply(gunRotation,leftRotation);
      this.reach(this.arms.left,leftAnchor,handRotation,support.elbowOffset);
      this.curlSupportThumb(leftAnchor,handRotation,support.thumb);
    }
    applyGltfAnimationClip(this.corrections,0);
    const actualRight=this.palm(this.arms.right),actualLeft=this.palm(this.arms.left);
    this.state={locomotion,holding,weapon:p.weapon,reloading,rightError:vec3.distance(actualRight,rightAnchor),leftError:vec3.distance(actualLeft,leftAnchor),rightPalm:Array.from(actualRight),leftPalm:Array.from(actualLeft),rightAnchor:Array.from(rightAnchor),leftAnchor:Array.from(leftAnchor)};
  }
  snapshot(){return {...this.state};}
}
