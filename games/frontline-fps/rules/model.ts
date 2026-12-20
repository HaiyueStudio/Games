import { NavMesh, NavMeshPath } from '@haiyue/engine/navigation';
import { MAPS, type ArenaMap, type Block, type MapId, type Vec3 } from '../maps/maps';
import { createSwarm, tickSwarm, swarmCommand, raySwarm, hurtBug, type SwarmState } from './swarm';
import { GRENADE_TYPES, GRENADE_ORDER, MAX_GRENADES, MAX_SMOKES, SMOKE_SECONDS, grenadeCount, flashExposure, flashOpacity, type GrenadeKind, type SmokeCloud } from './utilities';

import { WEAPONS, type WeaponId } from './weapons';
import { angleDiff, canSeeOpponent, noticeSideHit, turnTowardHit } from './perception';
import { STEP, RADIUS, HEIGHT, STEP_HEIGHT, random, direction, eye, inside, obstructed, groundHeight, grounded, rayBox, coverDistance, visible } from './spatial';
export { WEAPONS };export type { WeaponId };
export { STEP, RADIUS, HEIGHT, STEP_HEIGHT, random, direction, eye, obstructed, groundHeight, grounded, rayBox, coverDistance, visible };
export type Command = { forward?: number; strafe?: number; yaw?: number; pitch?: number; fire?: boolean; reload?: boolean; grenade?: boolean; grenadeKind?:GrenadeKind; jump?: boolean; crouch?: boolean; sprint?: boolean; aim?: boolean; weapon?: WeaponId };
export type Controller = 'human' | 'ai' | 'external';
export type Fighter = {
  id:number; name:string; team:0|1; controller:Controller; pos:Vec3; yaw:number; pitch:number; vy:number; crouch:boolean;
  hp:number; armor:number; alive:boolean; respawn:number; protection:number; kills:number; deaths:number;
  weapon:WeaponId; ammo:Record<WeaponId, {clip:number; reserve:number}>; cooldown:number; reload:number; switching:number; grenades:number;
  recoil:number; muzzle:number; hit:number; damageFlash:number; aiming:boolean; moving:boolean;
  flashbangs:number; smokeGrenades:number; utility:GrenadeKind; flash:number; flashStrength:number;
  route:number; think:number; path:Vec3[]; target:number; reaction:number; grenadeCooldown:number;
  hitBearing?:{ yaw:number; until:number };
};
export type Grenade = { id:number; owner:number; kind?:GrenadeKind; pos:Vec3; vel:Vec3; fuse:number };
export type Trace = { id:number; actor:number; weapon:WeaponId; from:Vec3; to:Vec3; age:number; team:0|1; hit:boolean };
export type Blast = { pos:Vec3; age:number };
export type CombatEvent = { kind:'shot'|'reload'|'grenade'|'explosion'|'flashbang'|'smoke'|'kill'|'hit'|'impact'; actor:number; victim?:number; weapon?:WeaponId|'grenade'; grenadeKind?:GrenadeKind; pos:Vec3; headshot?:boolean; direction?:Vec3; normal?:Vec3; enemy?:number;weakpoint?:boolean };
export type Match = {
  mode:'team'|'swarm';swarm:SwarmState|null;map:ArenaMap; fighters:Fighter[]; grenades:Grenade[]; smokes:SmokeCloud[]; traces:Trace[]; blasts:Blast[]; events:CombatEvent[];
  feed:{text:string; team:0|1; time:number;actor?:number;victim?:number;weapon?:WeaponId|'grenade';headshot?:boolean}[]; time:number; remaining:number; phase:'menu'|'playing'|'paused'|'finished';
  scores:[number,number]; goal:number; winner:0|1|'draw'|null; seed:number; serial:number; nav:NavMesh;
};
const clamp = (n:number,a:number,b:number) => Math.max(a,Math.min(b,n));
const copy = (p:Vec3):Vec3 => ({...p});
export function buildNavigation(map:ArenaMap):NavMesh {
  const cell=.5, columns=Math.ceil(map.width/cell),rows=Math.ceil(map.depth/cell),walkable=new Uint8Array(columns*rows),heights=new Float32Array(columns*rows);
  for(let z=0;z<rows;z++) for(let x=0;x<columns;x++){
    const pos={x:-map.width/2+(x+.5)*cell,y:0,z:-map.depth/2+(z+.5)*cell};
    for(const b of map.blocks)if((b.kind==='stair'||b.kind==='platform')&&inside(pos,b))pos.y=Math.max(pos.y,b.y+b.h/2);
    const index=z*columns+x;heights[index]=pos.y;walkable[index]=obstructed(map,{...pos,y:pos.y+STEP_HEIGHT},.08,HEIGHT-STEP_HEIGHT)?0:1;
  }
  return new NavMesh({origin:[-map.width/2,-map.depth/2],cellSize:cell,columns,rows,heights,walkable,maxStepHeight:STEP_HEIGHT});
}
const freshAmmo = ():Fighter['ammo'] => Object.fromEntries(Object.entries(WEAPONS).map(([id,w])=>[id,{clip:w.magazine,reserve:w.reserve}])) as Fighter['ammo'];
export function createMatch(mapId:MapId='dust-route',seed=20261129,teamSize=5):Match {
  const map=MAPS[mapId],fighters:Fighter[]=[];teamSize=clamp(Math.floor(teamSize),1,5);
  for(let team=0;team<2;team++) for(let i=0;i<teamSize;i++) {
    const id=fighters.length;
    fighters.push({id,name:id===0?'YOU':`${team===0?'ALPHA':'BRAVO'} ${i+1}`,team:(mapId==='swarm-outpost'?0:team) as 0|1,controller:id===0?'human':'ai',pos:copy(map.spawns[team as 0|1][i]!),yaw:team===0?0:Math.PI,pitch:0,vy:0,crouch:false,
      hp:100,armor:50,alive:true,respawn:0,protection:2,kills:0,deaths:0,weapon:i===3?'sniper':i===4?'pistol':'rifle',ammo:freshAmmo(),cooldown:0,reload:0,switching:0,grenades:2,recoil:0,muzzle:0,hit:0,damageFlash:0,aiming:false,moving:false,
      flashbangs:2,smokeGrenades:1,utility:'he',flash:0,flashStrength:0,route:id%map.routes.length,think:0,path:[],target:-1,reaction:0,grenadeCooldown:id===0?0:4+id});
  }
  const m:Match={mode:mapId==='swarm-outpost'?'swarm':'team',swarm:null,map,fighters,grenades:[],smokes:[],traces:[],blasts:[],events:[],feed:[],time:0,remaining:300,phase:'menu',scores:[0,0],goal:40,winner:null,seed:seed>>>0,serial:0,nav:buildNavigation(map)};
  if(m.mode==='swarm'){m.swarm=createSwarm(m);for(const p of fighters){p.name=p.id===0?'YOU':`守军 ${p.id+1}`;p.yaw=0;}}return m;
}
function hurt(m:Match,victim:Fighter,damage:number,actor:Fighter,weapon:WeaponId|'grenade',headshot=false,contact?:{pos:Vec3;direction:Vec3},blastOrigin?:Vec3):void {
  if(!victim.alive||victim.team===actor.team||victim.protection>0)return;
  const absorbed=Math.min(victim.armor,damage*.35);victim.armor-=absorbed;victim.hp=Math.max(0,victim.hp-damage+absorbed);victim.damageFlash=.35;actor.hit=.15;
  if(contact)noticeSideHit(victim,contact.direction,m.time);
  else if(blastOrigin)noticeSideHit(victim,{x:victim.pos.x-blastOrigin.x,y:0,z:victim.pos.z-blastOrigin.z},m.time);
  m.events.push({kind:'hit',actor:actor.id,victim:victim.id,pos:contact?copy(contact.pos):{...victim.pos,y:victim.pos.y+1},direction:contact?.direction??direction(actor.yaw,actor.pitch),weapon,headshot});
  if(victim.hp>0)return;
  victim.alive=false;victim.respawn=3;victim.deaths++;actor.kills++;m.scores[actor.team]++;
  m.events.push({kind:'kill',actor:actor.id,victim:victim.id,pos:copy(victim.pos),weapon,headshot});
  m.feed.unshift({text:`${actor.name}  ${weapon==='grenade'?'HE':WEAPONS[weapon].title}${headshot?' HEAD':''}  ${victim.name}`,team:actor.team,time:m.time,actor:actor.id,victim:victim.id,weapon,headshot});m.feed.length=Math.min(5,m.feed.length);
}
function shoot(m:Match,p:Fighter):void {
  const weapon=WEAPONS[p.weapon],ammo=p.ammo[p.weapon];if(!p.alive||p.cooldown>0||p.reload>0||p.switching>0||ammo.clip===0)return;
  ammo.clip--;p.cooldown=weapon.interval;p.muzzle=.07;
  const spread=weapon.spread*(p.aiming?.35:1)*(p.moving?2.4:1)*(grounded(m.map,p)?1:3)*(1+p.recoil*.6);
  const dir=direction(p.yaw+(random(m)-.5)*spread*2,p.pitch+(random(m)-.5)*spread*2),from=eye(p);
  let distance=coverDistance(m.map,from,dir,weapon.range),victim:Fighter|undefined,headshot=false;
  for(const enemy of m.fighters){
    if(!enemy.alive||enemy.team===p.team||enemy.protection>0)continue;
    const h=enemy.crouch?1.2:HEIGHT;
    const t=rayBox(from,dir,{x:enemy.pos.x,y:enemy.pos.y+h/2,z:enemy.pos.z,w:.6,h,d:.6,kind:'wall',solid:true},distance);
    if(t!==null&&t<distance){distance=t;victim=enemy;headshot=from.y+dir.y*t>enemy.pos.y+h-.35;}
  }
  const bug=m.swarm?raySwarm(m,from,dir,distance):null;if(bug)distance=bug.distance;
  const to={x:from.x+dir.x*distance,y:from.y+dir.y*distance,z:from.z+dir.z*distance};
  m.traces.push({id:++m.serial,actor:p.id,weapon:p.weapon,from,to,age:0,team:p.team,hit:!!victim||!!bug});p.recoil=Math.min(2.5,p.recoil+.27);
  m.events.push({kind:'shot',actor:p.id,pos:copy(from),weapon:p.weapon});
  if(bug)hurtBug(m,bug.enemy,weapon.damage*Math.max(.65,1-distance/250),p,bug.weak,to,dir);
  else if(victim)hurt(m,victim,weapon.damage*(headshot?3.5:1)*Math.max(.65,1-distance/250),p,p.weapon,headshot,{pos:to,direction:dir});
  else if(distance<weapon.range){
    // Derive the struck slab face, including edge/corner hits, from the same collision used by hitscan.
    const wall=m.map.blocks.find(b=>b.solid&&Math.abs((rayBox(from,dir,b,distance+.001)??Infinity)-distance)<.001);
    if(wall){
      const axes=[['x','w'],['y','h'],['z','d']] as const;
      const face=axes.filter(([axis,size])=>Math.abs(Math.abs(to[axis]-wall[axis])-wall[size]/2)<.001).sort(([a],[b])=>Math.abs(dir[b])-Math.abs(dir[a]))[0];
      if(face){const normal={x:0,y:0,z:0};normal[face[0]]=dir[face[0]]>0?-1:1;m.events.push({kind:'impact',actor:p.id,weapon:p.weapon,pos:to,direction:dir,normal});}
    }
  }
}
export function startReload(m:Match,p:Fighter):void {
  const ammo=p.ammo[p.weapon];if(!p.alive||p.reload>0||p.switching>0||ammo.clip>=WEAPONS[p.weapon].magazine||ammo.reserve<=0)return;
  p.reload=WEAPONS[p.weapon].reload;m.events.push({kind:'reload',actor:p.id,pos:copy(p.pos),weapon:p.weapon});
}
function throwGrenade(m:Match,p:Fighter):void {
  const kind=p.utility,definition=GRENADE_TYPES[kind];
  if(!p.alive||grenadeCount(p,kind)<=0||p.grenadeCooldown>0||p.switching>0||m.grenades.length>=MAX_GRENADES)return;
  p[definition.inventory]--;p.grenadeCooldown=1;const dir=direction(p.yaw,clamp(p.pitch+.16,-1.2,1.2)),from=eye(p);
  const offset=coverDistance(m.map,from,dir,.6);
  m.grenades.push({id:++m.serial,owner:p.id,kind,pos:{x:from.x+dir.x*offset*.8,y:from.y+dir.y*offset*.8,z:from.z+dir.z*offset*.8},vel:{x:dir.x*13,y:dir.y*13+3,z:dir.z*13},fuse:definition.fuse});
  m.events.push({kind:'grenade',actor:p.id,grenadeKind:kind,pos:copy(p.pos)});
}
export function moveFighter(map:ArenaMap,p:Fighter,c:Command,dt:number):void {
  p.crouch=!!c.crouch||(p.crouch&&obstructed(map,p.pos,RADIUS,HEIGHT));p.aiming=!!c.aim;
  if(c.yaw!==undefined)p.yaw=Number.isFinite(c.yaw)?c.yaw:p.yaw;
  if(c.pitch!==undefined)p.pitch=clamp(Number.isFinite(c.pitch)?c.pitch:0,-1.45,1.45);
  const onGround=grounded(map,p);if(c.jump&&onGround)p.vy=6;
  let f=clamp(c.forward??0,-1,1),s=clamp(c.strafe??0,-1,1);const length=Math.hypot(f,s);if(length>1){f/=length;s/=length;}
  p.moving=length>.05;const speed=WEAPONS[p.weapon].speed*(p.crouch?.48:c.sprint?1.22:p.aiming?.7:1);
  const dx=(-Math.sin(p.yaw)*f+Math.cos(p.yaw)*s)*speed*dt,dz=(-Math.cos(p.yaw)*f-Math.sin(p.yaw)*s)*speed*dt;
  const height=p.crouch?1.2:HEIGHT;
  for(const [axis,delta] of [['x',dx],['z',dz]] as const){
    const candidate=copy(p.pos);candidate[axis]+=delta;
    if(!obstructed(map,candidate,RADIUS,height)){p.pos[axis]=candidate[axis];continue;}
    if(onGround&&p.vy<=0){
      const top=groundHeight(map,candidate,p.pos.y+STEP_HEIGHT,RADIUS);candidate.y=top;
      if(top>p.pos.y+.035&&!obstructed(map,candidate,RADIUS,height)){p.pos[axis]=candidate[axis];p.pos.y=top;}
    }
  }
  if(onGround&&p.vy<=0){const floor=groundHeight(map,p.pos);if(p.pos.y-floor<=STEP_HEIGHT)p.pos.y=floor;}
  p.vy-=18*dt;const oldY=p.pos.y;p.pos.y+=p.vy*dt;
  const floor=groundHeight(map,p.pos,oldY+.06);
  if(p.pos.y<=floor){p.pos.y=floor;p.vy=0;}
  // Prevent jumping through the tunnel ceiling.
  for(const b of map.blocks)if(b.solid&&inside(p.pos,b,RADIUS)&&oldY+height<=b.y-b.h/2+.001&&p.pos.y+height>b.y-b.h/2){p.pos.y=b.y-b.h/2-height;p.vy=0;}
}
function botCommand(m:Match,p:Fighter,dt:number):Command {
  if(m.swarm)return swarmCommand(m,p,dt);
  if(flashOpacity(p)>.2){p.target=-1;p.think=0;p.reaction=.35;return {crouch:true,forward:-.15,reload:p.ammo[p.weapon].clip===0};}
  const hitYaw=turnTowardHit(p,m.time,dt);
  if(hitYaw!==undefined)return {yaw:hitYaw,pitch:p.pitch*.9,reload:p.ammo[p.weapon].clip===0};

  const sight=(enemy:Fighter|undefined):Vec3|undefined=>{
    if(!enemy?.alive||enemy.team===p.team||enemy.protection>0)return;
    const chest={...enemy.pos,y:enemy.pos.y+(enemy.crouch?.8:1.15)};
    if(canSeeOpponent(m,p,chest))return chest;
    const head=eye(enemy);
    return canSeeOpponent(m,p,head)?head:undefined;
  };
  const from=eye(p);
  let aim=sight(m.fighters[p.target]);
  if(!aim)p.target=-1;
  p.think-=dt;
  if(p.think<=0){
    p.think=.18+random(m)*.12;
    let nearest=p.target,range=aim?Math.hypot(aim.x-from.x,aim.z-from.z):Infinity;
    for(const enemy of m.fighters){
      const distance=Math.hypot(enemy.pos.x-from.x,enemy.pos.z-from.z);
      if(distance>=range)continue;
      const point=sight(enemy);
      if(point){nearest=enemy.id;range=distance;aim=point;}
    }
    if(nearest!==p.target){p.target=nearest;p.reaction=.23+random(m)*.22;}
  }
  p.reaction=Math.max(0,p.reaction-dt);
  if(aim){
    const dx=aim.x-from.x,dz=aim.z-from.z,dist=Math.hypot(dx,dz);
    const yaw=Math.atan2(-dx,-dz),pitch=Math.atan2(aim.y-from.y,dist),step=dt*3.8;
    const facing=p.yaw+clamp(angleDiff(yaw,p.yaw),-step,step),up=p.pitch+clamp(pitch-p.pitch,-step,step);
    const available=GRENADE_ORDER.filter(kind=>grenadeCount(p,kind)>0),toss=dist>9&&dist<24&&p.grenadeCooldown===0&&available.length>0&&random(m)<dt*.15;
    return {yaw:facing,pitch:up,fire:p.reaction===0&&Math.abs(angleDiff(yaw,facing))<.07&&Math.abs(pitch-up)<.08,forward:dist>28?.35:dist<6?-.35:0,strafe:Math.sin(m.time*1.4+p.id*2)>.4?.5:-.5,
      reload:p.ammo[p.weapon].clip===0,weapon:p.ammo[p.weapon].clip===0&&p.ammo[p.weapon].reserve===0?'pistol':p.weapon,
      grenade:toss,...(toss?{grenadeKind:available[(p.id+m.serial)%available.length]}:{}),aim:p.weapon==='sniper'};
  }
  if(p.path.length===0||Math.hypot(p.path.at(-1)!.x-p.pos.x,p.path.at(-1)!.z-p.pos.z)<1){
    p.route=(p.route+1+Math.floor(random(m)*3))%m.map.routes.length;const goal=m.map.routes[p.route]!;
    const path=m.nav.findPath([p.pos.x,p.pos.y,p.pos.z],[goal.x,goal.y,goal.z],{radius:RADIUS},new NavMeshPath());
    p.path=Array.from({length:path.pointCount},(_,i)=>({x:path.points[i*3]!,y:path.points[i*3+1]!,z:path.points[i*3+2]!}));
  }
  while(p.path.length&&Math.hypot(p.path[0]!.x-p.pos.x,p.path[0]!.z-p.pos.z)<.55)p.path.shift();
  const waypoint=p.path[0],yaw=waypoint?Math.atan2(p.pos.x-waypoint.x,p.pos.z-waypoint.z):p.yaw;
  const difference=angleDiff(yaw,p.yaw);
  return {yaw:p.yaw+clamp(difference,-dt*4,dt*4),pitch:p.pitch*.9,forward:Math.abs(difference)<.6?1:.15,reload:p.ammo[p.weapon].clip<WEAPONS[p.weapon].magazine*.5};
}
function respawn(m:Match,p:Fighter):void {
  delete p.hitBearing;
  // Prefer the spawn with the best distance to live opponents.
  const spawns=m.swarm?m.map.spawns.flat():m.map.spawns[p.team],ranked=spawns.map(pos=>({pos,d:Math.min(...m.fighters.filter(e=>e.alive&&e.team!==p.team).map(e=>Math.hypot(e.pos.x-pos.x,e.pos.z-pos.z)),100)})).sort((a,b)=>b.d-a.d);
  p.pos=copy(ranked[(p.id+p.deaths)%Math.min(2,ranked.length)]!.pos);p.yaw=p.team===0?0:Math.PI;p.pitch=0;p.vy=0;p.alive=true;p.hp=100;p.armor=50;p.protection=2;
  p.ammo=freshAmmo();p.grenades=2;p.flashbangs=2;p.smokeGrenades=1;p.flash=0;p.flashStrength=0;p.utility='he';p.cooldown=0;p.reload=0;p.switching=0;p.path=[];p.target=-1;p.grenadeCooldown=2;
}
/** Fixed-step authoritative simulation. Every controller emits the same Command type. */
export function tick(m:Match,commands:ReadonlyMap<number,Command>=new Map(),dt=STEP):void {
  if(m.phase!=='playing')return;
  m.events=[];dt=clamp(dt,0,.05);m.time+=dt;m.remaining=Math.max(0,m.remaining-dt);
  m.traces=m.traces.filter(t=>(t.age+=dt)<.09);m.blasts=m.blasts.filter(b=>(b.age+=dt)<.6);m.feed=m.feed.filter(f=>m.time-f.time<7);
  m.smokes=m.smokes.filter(cloud=>(cloud.age+=dt)<SMOKE_SECONDS);
  for(const p of m.fighters){
    for(const key of ['cooldown','switching','muzzle','hit','damageFlash','protection','grenadeCooldown','flash'] as const)p[key]=Math.max(0,p[key]-dt);
    if(p.flash===0)p.flashStrength=0;
    p.recoil=Math.max(0,p.recoil-dt*2.3);
    if(!p.alive){p.respawn-=dt;if(p.respawn<=0)respawn(m,p);continue;}
    if(p.reload>0){p.reload=Math.max(0,p.reload-dt);if(p.reload===0){const a=p.ammo[p.weapon],n=Math.min(WEAPONS[p.weapon].magazine-a.clip,a.reserve);a.clip+=n;a.reserve-=n;}}
    const c=p.controller==='ai'?botCommand(m,p,dt):commands.get(p.id)??{};
    if(c.grenadeKind&&Object.hasOwn(GRENADE_TYPES,c.grenadeKind))p.utility=c.grenadeKind;
    if(c.weapon&&c.weapon!==p.weapon&&Object.hasOwn(WEAPONS,c.weapon)){p.weapon=c.weapon;p.reload=0;p.switching=.35;}
    moveFighter(m.map,p,c,dt);if(c.reload)startReload(m,p);if(c.grenade)throwGrenade(m,p);if(c.fire)shoot(m,p);
  }
  for(const g of m.grenades){
    g.fuse-=dt;g.vel.y-=13*dt;
    for(const axis of ['x','y','z'] as const){
      const delta=g.vel[axis]*dt,origin=copy(g.pos),dir={x:0,y:0,z:0};dir[axis]=Math.sign(delta);
      let distance=Math.abs(delta);for(const b of m.map.blocks)if(b.solid){const t=rayBox(origin,dir,b,distance,.09);if(t!==null)distance=Math.min(distance,t);}
      g.pos[axis]+=Math.sign(delta)*Math.max(0,distance-.001);if(distance<Math.abs(delta))g.vel[axis]*=-.48;
    }
    if(g.pos.y<.1){g.pos.y=.1;g.vel.y=Math.abs(g.vel.y)*.45;g.vel.x*=.8;g.vel.z*=.8;}
    if(g.fuse>0)continue;
    if(g.kind==='smoke'){
      m.smokes.push({id:g.id,pos:copy(g.pos),age:0});if(m.smokes.length>MAX_SMOKES)m.smokes.shift();
      m.events.push({kind:'smoke',actor:g.owner,grenadeKind:'smoke',pos:copy(g.pos)});continue;
    }
    if(g.kind==='flash'){
      for(const p of m.fighters)if(p.alive&&visible(m.map,g.pos,eye(p))){const exposure=flashExposure(p,g.pos);p.flash=Math.max(p.flash,exposure*4.5);p.flashStrength=Math.max(p.flashStrength,exposure);}
      for(const e of m.swarm?.enemies??[]){const d=Math.hypot(e.pos.x-g.pos.x,e.pos.y+.5-g.pos.y,e.pos.z-g.pos.z);if(e.hp>0&&d<24&&visible(m.map,g.pos,{...e.pos,y:e.pos.y+.5}))e.stun=Math.max(e.stun,2.5*(1-d/24));}
      m.events.push({kind:'flashbang',actor:g.owner,grenadeKind:'flash',pos:copy(g.pos)});continue;
    }
    const owner=m.fighters[g.owner]!;m.blasts.push({pos:copy(g.pos),age:0});m.events.push({kind:'explosion',actor:g.owner,pos:copy(g.pos)});
    for(const e of m.swarm?.enemies??[]){const point={...e.pos,y:e.pos.y+.5},d=Math.hypot(point.x-g.pos.x,point.y-g.pos.y,point.z-g.pos.z);if(e.hp>0&&d<8&&visible(m.map,g.pos,point))hurtBug(m,e,(1-d/8)*155,owner,false,point,{x:0,y:1,z:0},true);}
    for(const p of m.fighters){const d=Math.hypot(p.pos.x-g.pos.x,p.pos.y+.8-g.pos.y,p.pos.z-g.pos.z);if(d<8&&visible(m.map,g.pos,{...p.pos,y:p.pos.y+.8}))hurt(m,p,(1-d/8)*155,owner,'grenade',false,undefined,g.pos);}
  }
  m.grenades=m.grenades.filter(g=>g.fuse>0);
  if(m.swarm){tickSwarm(m,dt);return;}
  if(m.scores[0]>=m.goal||m.scores[1]>=m.goal||m.remaining===0){m.phase='finished';m.winner=m.scores[0]===m.scores[1]?'draw':m.scores[0]>m.scores[1]?0:1;}
}
