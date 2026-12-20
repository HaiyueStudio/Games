import { NavMeshPath } from '@haiyue/engine/navigation';
import { direction, eye, groundHeight, obstructed, random, rayBox, visible } from './spatial';
import { WEAPONS } from './weapons';
import type { Command, Fighter, Match } from './model';
import { smokeObscuration } from './utilities';
import { canSeeOpponent, noticeSideHit, turnTowardHit } from './perception';
import type { Vec3, Block } from '../maps/maps';

export const MAX_SWARM_ENEMIES=48, MAX_SWARM_ELITES=8, SURVIVAL_SECONDS=300;
export type BugKind='crawler'|'runner'|'elite';
export type SwarmEnemy={id:number;kind:BugKind;pos:Vec3;yaw:number;hp:number;maxHp:number;attack:number;death:number;stun:number;lane:number;waypoint:number;age:number};
export type SwarmState={core:{pos:Vec3;hp:number;maxHp:number};enemies:SwarmEnemy[];wave:number;spawned:number;kills:number;eliteKills:number;nextSpawn:number;nextElite:number;paths:Vec3[][];supplies:number[]};
export const SWARM_SUPPLIES=[{x:-7,y:0,z:21},{x:7,y:0,z:21}] as const;
export function swarmDifficulty(time:number){const wave=Math.min(10,1+Math.floor(time/30));return {wave,interval:Math.max(.55,3.2-wave*.27),batch:wave<4?1:wave<8?2:3,cap:Math.min(40,5+wave*4)};}
export function bugShape(e:Pick<SwarmEnemy,'kind'>){return e.kind==='elite'?{w:2.9,h:2.15,d:3.1,r:.8,speed:2.2}:{w:1.9,h:.85,d:1.9,r:.42,speed:e.kind==='runner'?4.5:3.1};}
export function weakPoint(e:SwarmEnemy):{pos:Vec3;radius:number}{const z=.25;return {pos:{x:e.pos.x+Math.sin(e.yaw)*z,y:e.pos.y+1.85,z:e.pos.z+Math.cos(e.yaw)*z},radius:.36};}
const delta=(a:number,b:number)=>Math.atan2(Math.sin(a-b),Math.cos(a-b));
export function createSwarm(m:Match):SwarmState {
  const lanes=[[-26,-39],[-9,-39],[9,-39],[26,-39],[-38,-7],[38,-7]],paths=lanes.map(([x,z])=>{
    const path=m.nav.findPath([x!,0,z!],[0,0,17.5],{radius:.85},new NavMeshPath());
    if(path.status!=='complete')throw Error('Outpost approach is not connected');
    return Array.from({length:path.pointCount},(_,i)=>({x:path.points[i*3]!,y:path.points[i*3+1]!,z:path.points[i*3+2]!}));
  });
  return {core:{pos:{x:0,y:0,z:21},hp:2400,maxHp:2400},enemies:[],wave:1,spawned:0,kills:0,eliteKills:0,nextSpawn:2,nextElite:65,paths,supplies:Array(10).fill(-20)};
}
export function spawnBug(m:Match,kind:BugKind='crawler',lane?:number):SwarmEnemy|null {
  const s=m.swarm;if(!s||s.enemies.length>=MAX_SWARM_ENEMIES)return null;
  if(s.enemies.filter(e=>e.kind==='elite').length>=(kind==='elite'?MAX_SWARM_ELITES:Infinity))return null;
  if(kind!=='elite'&&s.enemies.filter(e=>e.kind!=='elite').length>=40)return null;
  lane??=Math.floor(random(m)*s.paths.length);const start=s.paths[lane]![0]!,hp=kind==='elite'?520+s.wave*30:(kind==='runner'?55:70)*(1+(s.wave-1)*.06);
  const candidate={x:start.x+(random(m)-.5)*2,y:start.y,z:start.z+(random(m)-.5)*2};
  const e:SwarmEnemy={id:++m.serial,kind,pos:obstructed(m.map,candidate,.85,2.15)?{...start}:candidate,yaw:0,hp,maxHp:hp,attack:0,death:0,stun:0,lane,waypoint:1,age:0};s.enemies.push(e);s.spawned++;return e;
}
/** Rotated local body bounds and a protruding front weak sac share the renderer's coordinates. */
export function raySwarm(m:Match,origin:Vec3,dir:Vec3,limit:number):{enemy:SwarmEnemy;distance:number;weak:boolean}|null {
  let found:ReturnType<typeof raySwarm>=null;
  for(const e of m.swarm?.enemies??[]){
    if(e.hp<=0)continue;const shape=bugShape(e),c=Math.cos(e.yaw),s=Math.sin(e.yaw),dx=origin.x-e.pos.x,dz=origin.z-e.pos.z;
    const from={x:dx*c-dz*s,y:origin.y-e.pos.y,z:dx*s+dz*c},d={x:dir.x*c-dir.z*s,y:dir.y,z:dir.x*s+dir.z*c};
    const height=e.kind==='elite'?1.05:shape.h,body:Block={x:0,y:height/2,z:0,w:shape.w,h:height,d:shape.d,kind:'wall',solid:true};
    let hit=rayBox(from,d,body,limit);
    if(e.kind==='elite'){const tail=rayBox(from,d,{x:0,y:1.6,z:.72,w:.6,h:1.1,d:.6,kind:'wall',solid:true},limit);if(tail!==null&&(hit===null||tail<hit))hit=tail;}
    let distance=hit,weak=false;
    if(e.kind==='elite'){
      const point=weakPoint(e),ox=origin.x-point.pos.x,oy=origin.y-point.pos.y,oz=origin.z-point.pos.z,b=ox*dir.x+oy*dir.y+oz*dir.z,disc=b*b-(ox*ox+oy*oy+oz*oz-point.radius**2);
      if(disc>=0){const t=Math.max(0,-b-Math.sqrt(disc));if(t<limit&&(hit===null||t<=hit+.08)){distance=t;weak=true;}}
    }
    if(distance!==null&&distance<limit){limit=distance;found={enemy:e,distance,weak};}
  }return found;
}
export function hurtBug(m:Match,e:SwarmEnemy,damage:number,p:Fighter,weak:boolean,pos:Vec3,dir:Vec3,explosive=false):void {
  if(!m.swarm||e.hp<=0)return;
  const multiplier=e.kind==='elite'?(explosive?.65:weak?3.5:.12):1;e.hp=Math.max(0,e.hp-damage*multiplier);p.hit=.15;
  m.events.push({kind:'hit',actor:p.id,enemy:e.id,weakpoint:weak,pos:{...pos},direction:{...dir},weapon:explosive?'grenade':p.weapon});
  if(e.hp>0)return;e.death=0;p.kills++;m.scores[0]++;m.swarm.kills++;if(e.kind==='elite')m.swarm.eliteKills++;
  m.events.push({kind:'kill',actor:p.id,enemy:e.id,weakpoint:weak,pos:{...e.pos},weapon:explosive?'grenade':p.weapon});
  if(e.kind==='elite'){m.feed.unshift({text:`${p.name}  ›  重甲精英`,team:0,time:m.time,actor:p.id});m.feed.length=Math.min(5,m.feed.length);}
}
export function swarmCommand(m:Match,p:Fighter,dt:number):Command {
  const s=m.swarm!;if(p.flash>.5)return {reload:p.ammo[p.weapon].clip===0,crouch:true};
  const hitYaw=turnTowardHit(p,m.time,dt);
  if(hitYaw!==undefined)return {yaw:hitYaw,pitch:p.pitch*.9,reload:p.ammo[p.weapon].clip===0};
  const low=p.ammo[p.weapon].reserve<10||p.hp<35;
  let target:Vec3|undefined,range=Infinity;
  if(!low)for(const enemy of s.enemies){
    const distance=Math.hypot(enemy.pos.x-p.pos.x,enemy.pos.z-p.pos.z);
    if(enemy.hp<=0||distance>=range)continue;
    const weak=enemy.kind==='elite'?weakPoint(enemy).pos:undefined;
    const body={...enemy.pos,y:enemy.pos.y+(enemy.kind==='elite'?1.1:.45)};
    const point=weak&&canSeeOpponent(m,p,weak)?weak:canSeeOpponent(m,p,body)?body:undefined;
    if(point){target=point;range=distance;}
  }
  const station=[...SWARM_SUPPLIES].sort((a,b)=>Math.hypot(a.x-p.pos.x,a.z-p.pos.z)-Math.hypot(b.x-p.pos.x,b.z-p.pos.z))[0]!;
  let moveGoal:Vec3|null=null;
  p.think-=dt;
  if(!target||low){const destination=low?station:{x:(p.id%5-2)*5,y:0,z:p.id<5?8:15};const goalKey=low?(station.x<0?100:101):200+p.id;if(p.route!==goalKey||p.think<=0&&Math.hypot(destination.x-p.pos.x,destination.z-p.pos.z)>2){p.route=goalKey;p.think=1.2;const path=m.nav.findPath([p.pos.x,p.pos.y,p.pos.z],[destination.x,destination.y,destination.z],{radius:.32},new NavMeshPath());p.path=Array.from({length:path.pointCount},(_,i)=>({x:path.points[i*3]!,y:path.points[i*3+1]!,z:path.points[i*3+2]!}));}while(p.path.length&&Math.hypot(p.path[0]!.x-p.pos.x,p.path[0]!.z-p.pos.z)<.6)p.path.shift();moveGoal=p.path[0]??destination;}
  const aim=target??moveGoal!;
  const dx=aim.x-p.pos.x,dz=aim.z-p.pos.z,dist=Math.hypot(dx,dz),standingGuard=!target&&!low&&dist<=.6;
  const yaw=standingGuard?(p.id%5-2)*-.32:Math.atan2(-dx,-dz),pitch=standingGuard?0:Math.atan2(aim.y-eye(p).y,dist),turn=dt*4.5;
  const facing=p.yaw+Math.max(-turn,Math.min(turn,delta(yaw,p.yaw))),up=p.pitch+Math.max(-turn,Math.min(turn,pitch-p.pitch));
  const pulse=Math.floor((m.time+p.id*.037)/.3)!==Math.floor((m.time-dt+p.id*.037)/.3);
  const fire=!!target&&!low&&dist<42&&Math.abs(delta(yaw,facing))<.09&&Math.abs(up-pitch)<.08&&pulse;
  return {yaw:facing,pitch:up,fire,aim:p.weapon==='sniper',forward:low?(dist>.6&&Math.abs(delta(yaw,facing))<.5?1:0):target?(dist<4?-.4:0):dist>.6&&Math.abs(delta(yaw,facing))<.5?.7:0,reload:p.ammo[p.weapon].clip===0||!target&&p.ammo[p.weapon].clip<WEAPONS[p.weapon].magazine*.5};
}
function attackFighter(m:Match,e:SwarmEnemy,p:Fighter):void {
  if(p.protection>0)return;const damage=e.kind==='elite'?32:9,absorb=Math.min(p.armor,damage*.35);p.armor-=absorb;p.hp=Math.max(0,p.hp-damage+absorb);p.damageFlash=.35;
  noticeSideHit(p,{x:p.pos.x-e.pos.x,y:0,z:p.pos.z-e.pos.z},m.time);
  m.events.push({kind:'hit',actor:-e.id,victim:p.id,pos:{...p.pos,y:p.pos.y+.9},direction:direction(e.yaw,0)});
  if(p.hp>0)return;p.alive=false;p.deaths++;p.respawn=3;m.scores[1]++;m.events.push({kind:'kill',actor:-e.id,victim:p.id,pos:{...p.pos}});
}
export function tickSwarm(m:Match,dt:number):void {
  const s=m.swarm!;s.wave=swarmDifficulty(m.time).wave;const difficulty=swarmDifficulty(m.time);
  s.nextSpawn-=dt;if(s.nextSpawn<=0){s.nextSpawn+=difficulty.interval;for(let i=0;i<difficulty.batch&&s.enemies.filter(e=>e.hp>0&&e.kind!=='elite').length<difficulty.cap;i++)spawnBug(m,s.wave>=4&&s.spawned%4===0?'runner':'crawler');}
  s.nextElite-=dt;if(s.nextElite<=0){s.nextElite=s.wave>=8?28:40;spawnBug(m,'elite');}
  for(const p of m.fighters)if(p.alive&&m.time-s.supplies[p.id]!>=20&&SWARM_SUPPLIES.some(c=>Math.hypot(p.pos.x-c.x,p.pos.z-c.z)<2.8)){
    for(const [id,weapon] of Object.entries(WEAPONS))p.ammo[id as keyof typeof WEAPONS].reserve=weapon.reserve;
    p.hp=Math.min(100,p.hp+30);p.armor=Math.min(50,p.armor+20);p.grenades=Math.min(2,p.grenades+1);p.flashbangs=Math.min(2,p.flashbangs+1);p.smokeGrenades=1;s.supplies[p.id]=m.time;
  }
  for(const e of s.enemies){
    e.age+=dt;e.attack=Math.max(0,e.attack-dt);e.stun=Math.max(0,e.stun-dt);if(e.hp<=0){e.death+=dt;continue;}if(e.stun>0)continue;
    const shape=bugShape(e),near=m.fighters.filter(p=>p.alive&&p.protection<=0&&Math.abs(p.pos.y-e.pos.y)<1.9&&Math.hypot(p.pos.x-e.pos.x,p.pos.z-e.pos.z)<10&&visible(m.map,{...e.pos,y:e.pos.y+.5},eye(p))&&smokeObscuration(m,e.pos,eye(p))<.65).sort((a,b)=>Math.hypot(a.pos.x-e.pos.x,a.pos.z-e.pos.z)-Math.hypot(b.pos.x-e.pos.x,b.pos.z-e.pos.z))[0];
    const path=s.paths[e.lane]!;while(e.waypoint<path.length-1&&Math.hypot(path[e.waypoint]!.x-e.pos.x,path[e.waypoint]!.z-e.pos.z)<.8)e.waypoint++;
    const goal=near?.pos??path[e.waypoint]??s.core.pos,dx=goal.x-e.pos.x,dz=goal.z-e.pos.z,distance=Math.hypot(dx,dz),coreDistance=Math.hypot(e.pos.x-s.core.pos.x,e.pos.z-s.core.pos.z);
    if((near&&distance<shape.r+1)||(!near&&coreDistance<4.5)){
      if(e.attack===0){e.attack=e.kind==='elite'?1.3:1;if(near)attackFighter(m,e,near);else s.core.hp=Math.max(0,s.core.hp-(e.kind==='elite'?38:7));}continue;
    }
    let steerX=dx/Math.max(.001,distance),steerZ=dz/Math.max(.001,distance);for(const other of s.enemies){if(other===e||other.hp<=0)continue;const ox=e.pos.x-other.pos.x,oz=e.pos.z-other.pos.z,d=Math.hypot(ox,oz),space=shape.r+bugShape(other).r;if(d>.001&&d<space){const push=(space-d)/space;steerX+=ox/d*push;steerZ+=oz/d*push;}}const steering=Math.max(1,Math.hypot(steerX,steerZ));
    const yaw=Math.atan2(-dx,-dz);e.yaw+=Math.max(-dt*5,Math.min(dt*5,delta(yaw,e.yaw)));
    for(const [axis,amount] of [['x',steerX],['z',steerZ]] as const){const candidate={...e.pos};candidate[axis]+=amount/steering*shape.speed*dt;candidate.y=groundHeight(m.map,candidate,e.pos.y+.28,shape.r*.5);if(!obstructed(m.map,candidate,shape.r,shape.h))e.pos=candidate;}
  }
  s.enemies=s.enemies.filter(e=>e.hp>0||e.death<2.1);
  if(s.core.hp<=0){m.phase='finished';m.winner=1;}else if(m.remaining===0){m.phase='finished';m.winner=0;}
}
