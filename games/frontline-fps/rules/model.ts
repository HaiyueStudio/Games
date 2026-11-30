import { NavMesh, NavMeshPath } from '@haiyue/engine/navigation';
import { MAPS, type ArenaMap, type Block, type MapId, type Vec3 } from '../maps/maps';

export type WeaponId = 'rifle' | 'pistol' | 'sniper';
export const WEAPONS = {
  rifle: { title:'AK-47', magazine:30, reserve:120, interval:.105, reload:2.35, damage:29, spread:.012, range:100, speed:5.3 },
  pistol: { title:'M1911', magazine:12, reserve:60, interval:.23, reload:1.4, damage:25, spread:.009, range:65, speed:6.1 },
  sniper: { title:'SVD', magazine:5, reserve:25, interval:1.25, reload:3, damage:95, spread:.0015, range:140, speed:4.3 },
} as const;
export type Command = { forward?: number; strafe?: number; yaw?: number; pitch?: number; fire?: boolean; reload?: boolean; grenade?: boolean; jump?: boolean; crouch?: boolean; sprint?: boolean; aim?: boolean; weapon?: WeaponId };
export type Controller = 'human' | 'ai' | 'external';
export type Fighter = {
  id:number; name:string; team:0|1; controller:Controller; pos:Vec3; yaw:number; pitch:number; vy:number; crouch:boolean;
  hp:number; armor:number; alive:boolean; respawn:number; protection:number; kills:number; deaths:number;
  weapon:WeaponId; ammo:Record<WeaponId, {clip:number; reserve:number}>; cooldown:number; reload:number; switching:number; grenades:number;
  recoil:number; muzzle:number; hit:number; damageFlash:number; aiming:boolean; moving:boolean;
  route:number; think:number; path:Vec3[]; target:number; reaction:number; grenadeCooldown:number;
};
export type Grenade = { id:number; owner:number; pos:Vec3; vel:Vec3; fuse:number };
export type Trace = { id:number; actor:number; weapon:WeaponId; from:Vec3; to:Vec3; age:number; team:0|1; hit:boolean };
export type Blast = { pos:Vec3; age:number };
export type CombatEvent = { kind:'shot'|'reload'|'grenade'|'explosion'|'kill'|'hit'|'impact'; actor:number; victim?:number; weapon?:WeaponId|'grenade'; pos:Vec3; headshot?:boolean; direction?:Vec3; normal?:Vec3 };
export type Match = {
  map:ArenaMap; fighters:Fighter[]; grenades:Grenade[]; traces:Trace[]; blasts:Blast[]; events:CombatEvent[];
  feed:{text:string; team:0|1; time:number;actor?:number;victim?:number;weapon?:WeaponId|'grenade';headshot?:boolean}[]; time:number; remaining:number; phase:'menu'|'playing'|'paused'|'finished';
  scores:[number,number]; goal:number; winner:0|1|'draw'|null; seed:number; serial:number; nav:NavMesh;
};
export const STEP = 1 / 60, RADIUS = .32, HEIGHT = 1.75, STEP_HEIGHT = .28;
const clamp = (n:number,a:number,b:number) => Math.max(a,Math.min(b,n));
const copy = (p:Vec3):Vec3 => ({...p});
export function random(m:Match):number { m.seed = (Math.imul(m.seed,1664525)+1013904223)>>>0; return m.seed/4294967296; }
export function direction(yaw:number,pitch:number):Vec3 { const c=Math.cos(pitch);return {x:-Math.sin(yaw)*c,y:Math.sin(pitch),z:-Math.cos(yaw)*c}; }
export function eye(p:Fighter):Vec3 { return {x:p.pos.x,y:p.pos.y+(p.crouch?1.05:1.57),z:p.pos.z}; }
function inside(pos:Vec3,b:Block,r=0):boolean { return Math.abs(pos.x-b.x)<b.w/2+r && Math.abs(pos.z-b.z)<b.d/2+r; }
export function obstructed(map:ArenaMap,pos:Vec3,r=RADIUS,height=HEIGHT):boolean {
  return Math.abs(pos.x)>map.width/2-r-.6 || Math.abs(pos.z)>map.depth/2-r-.6 || map.blocks.some(b=>b.solid && b.y-b.h/2<pos.y+height-.01 && b.y+b.h/2>pos.y+.035 && inside(pos,b,r));
}
/** Highest supporting top below the feet; also used for ledge landings and grounded jumps. */
export function groundHeight(map:ArenaMap,pos:Vec3,ceiling=pos.y+.06,r=RADIUS*.6):number {
  let floor=0;for(const b of map.blocks)if(b.solid&&inside(pos,b,r)&&b.y+b.h/2<=ceiling)floor=Math.max(floor,b.y+b.h/2);return floor;
}
export function grounded(map:ArenaMap,p:Pick<Fighter,'pos'|'vy'>):boolean {
  return p.vy<=0&&Math.abs(p.pos.y-groundHeight(map,p.pos))<.06;
}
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
    fighters.push({id,name:id===0?'YOU':`${team===0?'ALPHA':'BRAVO'} ${i+1}`,team:team as 0|1,controller:id===0?'human':'ai',pos:copy(map.spawns[team as 0|1][i]!),yaw:team===0?0:Math.PI,pitch:0,vy:0,crouch:false,
      hp:100,armor:50,alive:true,respawn:0,protection:2,kills:0,deaths:0,weapon:i===3?'sniper':i===4?'pistol':'rifle',ammo:freshAmmo(),cooldown:0,reload:0,switching:0,grenades:2,recoil:0,muzzle:0,hit:0,damageFlash:0,aiming:false,moving:false,
      route:id%map.routes.length,think:0,path:[],target:-1,reaction:0,grenadeCooldown:id===0?0:4+id});
  }
  return {map,fighters,grenades:[],traces:[],blasts:[],events:[],feed:[],time:0,remaining:300,phase:'menu',scores:[0,0],goal:40,winner:null,seed:seed>>>0,serial:0,nav:buildNavigation(map)};
}
/** Slab intersection, in world metres. Shared by hitscan, cover visibility and grenades. */
export function rayBox(origin:Vec3,dir:Vec3,b:Block,limit=Infinity,padding=0):number|null {
  let near=0,far=limit;
  for(const [axis,size] of [['x','w'],['y','h'],['z','d']] as const) {
    const lo=b[axis]-b[size]/2-padding,hi=b[axis]+b[size]/2+padding,d=dir[axis],o=origin[axis];
    if(Math.abs(d)<1e-8){if(o<lo||o>hi)return null;continue;}
    const a=(lo-o)/d,c=(hi-o)/d;near=Math.max(near,Math.min(a,c));far=Math.min(far,Math.max(a,c));if(near>far)return null;
  }
  return near>=0&&near<=limit?near:null;
}
export function coverDistance(map:ArenaMap,origin:Vec3,dir:Vec3,limit:number):number {
  let distance=limit;for(const b of map.blocks)if(b.solid){const t=rayBox(origin,dir,b,distance);if(t!==null)distance=t;}return distance;
}
export function visible(map:ArenaMap,from:Vec3,to:Vec3):boolean {
  const d=Math.hypot(to.x-from.x,to.y-from.y,to.z-from.z);if(d<.001)return true;
  return coverDistance(map,from,{x:(to.x-from.x)/d,y:(to.y-from.y)/d,z:(to.z-from.z)/d},d)>=d-.05;
}
function hurt(m:Match,victim:Fighter,damage:number,actor:Fighter,weapon:WeaponId|'grenade',headshot=false,contact?:{pos:Vec3;direction:Vec3}):void {
  if(!victim.alive||victim.team===actor.team||victim.protection>0)return;
  const absorbed=Math.min(victim.armor,damage*.35);victim.armor-=absorbed;victim.hp=Math.max(0,victim.hp-damage+absorbed);victim.damageFlash=.35;actor.hit=.15;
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
  const to={x:from.x+dir.x*distance,y:from.y+dir.y*distance,z:from.z+dir.z*distance};
  m.traces.push({id:++m.serial,actor:p.id,weapon:p.weapon,from,to,age:0,team:p.team,hit:!!victim});p.recoil=Math.min(2.5,p.recoil+.27);
  m.events.push({kind:'shot',actor:p.id,pos:copy(from),weapon:p.weapon});
  if(victim)hurt(m,victim,weapon.damage*(headshot?3.5:1)*Math.max(.65,1-distance/250),p,p.weapon,headshot,{pos:to,direction:dir});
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
  if(!p.alive||p.grenades<=0||p.grenadeCooldown>0||p.switching>0)return;
  p.grenades--;p.grenadeCooldown=1;const dir=direction(p.yaw,clamp(p.pitch+.16,-1.2,1.2)),from=eye(p);
  const offset=coverDistance(m.map,from,dir,.6);
  m.grenades.push({id:++m.serial,owner:p.id,pos:{x:from.x+dir.x*offset*.8,y:from.y+dir.y*offset*.8,z:from.z+dir.z*offset*.8},vel:{x:dir.x*13,y:dir.y*13+3,z:dir.z*13},fuse:1.8});
  m.events.push({kind:'grenade',actor:p.id,pos:copy(p.pos)});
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
const angleDiff=(a:number,b:number)=>Math.atan2(Math.sin(a-b),Math.cos(a-b));
function botCommand(m:Match,p:Fighter,dt:number):Command {
  const from=eye(p);p.think-=dt;
  if(p.think<=0){
    p.think=.18+random(m)*.12;
    const enemies=m.fighters.filter(e=>e.alive&&e.team!==p.team&&e.protection<=0&&visible(m.map,from,eye(e))).sort((a,b)=>Math.hypot(a.pos.x-p.pos.x,a.pos.z-p.pos.z)-Math.hypot(b.pos.x-p.pos.x,b.pos.z-p.pos.z));
    const next=enemies[0]?.id??-1;if(next!==p.target){p.target=next;p.reaction=.23+random(m)*.22;}
  }
  p.reaction=Math.max(0,p.reaction-dt);
  const target=m.fighters[p.target];
  if(target?.alive&&visible(m.map,from,eye(target))){
    const dx=target.pos.x-p.pos.x,dz=target.pos.z-p.pos.z,dist=Math.hypot(dx,dz),aim={...eye(target),y:target.pos.y+1.15};
    const yaw=Math.atan2(-dx,-dz),pitch=Math.atan2(aim.y-from.y,dist),step=dt*3.8;
    const facing=p.yaw+clamp(angleDiff(yaw,p.yaw),-step,step),up=p.pitch+clamp(pitch-p.pitch,-step,step);
    return {yaw:facing,pitch:up,fire:p.reaction===0&&Math.abs(angleDiff(yaw,facing))<.07,forward:dist>28?.35:dist<6?-.35:0,strafe:Math.sin(m.time*1.4+p.id*2)>.4?.5:-.5,
      reload:p.ammo[p.weapon].clip===0,weapon:p.ammo[p.weapon].clip===0&&p.ammo[p.weapon].reserve===0?'pistol':p.weapon,
      grenade:dist>9&&dist<24&&p.grenadeCooldown===0&&random(m)<dt*.15,aim:p.weapon==='sniper'};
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
  // Prefer the spawn with the best distance to live opponents.
  const spawns=m.map.spawns[p.team],ranked=spawns.map(pos=>({pos,d:Math.min(...m.fighters.filter(e=>e.alive&&e.team!==p.team).map(e=>Math.hypot(e.pos.x-pos.x,e.pos.z-pos.z)),100)})).sort((a,b)=>b.d-a.d);
  p.pos=copy(ranked[(p.id+p.deaths)%Math.min(2,ranked.length)]!.pos);p.yaw=p.team===0?0:Math.PI;p.pitch=0;p.vy=0;p.alive=true;p.hp=100;p.armor=50;p.protection=2;
  p.ammo=freshAmmo();p.grenades=2;p.cooldown=0;p.reload=0;p.switching=0;p.path=[];p.target=-1;p.grenadeCooldown=2;
}
/** Fixed-step authoritative simulation. Every controller emits the same Command type. */
export function tick(m:Match,commands:ReadonlyMap<number,Command>=new Map(),dt=STEP):void {
  if(m.phase!=='playing')return;
  m.events=[];dt=clamp(dt,0,.05);m.time+=dt;m.remaining=Math.max(0,m.remaining-dt);
  m.traces=m.traces.filter(t=>(t.age+=dt)<.09);m.blasts=m.blasts.filter(b=>(b.age+=dt)<.6);m.feed=m.feed.filter(f=>m.time-f.time<7);
  for(const p of m.fighters){
    for(const key of ['cooldown','switching','muzzle','hit','damageFlash','protection','grenadeCooldown'] as const)p[key]=Math.max(0,p[key]-dt);
    p.recoil=Math.max(0,p.recoil-dt*2.3);
    if(!p.alive){p.respawn-=dt;if(p.respawn<=0)respawn(m,p);continue;}
    if(p.reload>0){p.reload=Math.max(0,p.reload-dt);if(p.reload===0){const a=p.ammo[p.weapon],n=Math.min(WEAPONS[p.weapon].magazine-a.clip,a.reserve);a.clip+=n;a.reserve-=n;}}
    const c=p.controller==='ai'?botCommand(m,p,dt):commands.get(p.id)??{};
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
    const owner=m.fighters[g.owner]!;m.blasts.push({pos:copy(g.pos),age:0});m.events.push({kind:'explosion',actor:g.owner,pos:copy(g.pos)});
    for(const p of m.fighters){const d=Math.hypot(p.pos.x-g.pos.x,p.pos.y+.8-g.pos.y,p.pos.z-g.pos.z);if(d<8&&visible(m.map,g.pos,{...p.pos,y:p.pos.y+.8}))hurt(m,p,(1-d/8)*155,owner,'grenade');}
  }
  m.grenades=m.grenades.filter(g=>g.fuse>0);
  if(m.scores[0]>=m.goal||m.scores[1]>=m.goal||m.remaining===0){m.phase='finished';m.winner=m.scores[0]===m.scores[1]?'draw':m.scores[0]>m.scores[1]?0:1;}
}
