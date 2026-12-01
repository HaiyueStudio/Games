import { MAX_SWARM_ENEMIES, type SwarmState } from '../rules/swarm';
type EnemyTuple=[number,number,number,number,number,number,number,number,number,number,number,number];
export type WireSwarm={core:[number,number];wave:number;spawned:number;kills:number;elites:number;enemies:EnemyTuple[]};
const kinds=['crawler','runner','elite'] as const;
const round=(v:number)=>Math.round(v*1000)/1000;
export function encodeSwarm(s:SwarmState|null):WireSwarm|null{return s?{core:[round(s.core.hp),s.core.maxHp],wave:s.wave,spawned:s.spawned,kills:s.kills,elites:s.eliteKills,enemies:s.enemies.map(e=>[e.id,kinds.indexOf(e.kind),round(e.pos.x),round(e.pos.y),round(e.pos.z),round(e.yaw),round(e.hp),round(e.maxHp),round(e.attack),round(e.death),round(e.stun),round(e.age)])}:null;}
export function decodeSwarm(w:WireSwarm|null,previous:SwarmState|null):SwarmState|null{
  if(!w)return null;if(!previous)throw Error('Missing outpost state');
  return {...previous,core:{...previous.core,hp:w.core[0],maxHp:w.core[1]},wave:w.wave,spawned:w.spawned,kills:w.kills,eliteKills:w.elites,enemies:w.enemies.map(e=>({id:e[0],kind:kinds[e[1]]!,pos:{x:e[2],y:e[3],z:e[4]},yaw:e[5],hp:e[6],maxHp:e[7],attack:e[8],death:e[9],stun:e[10],age:e[11],lane:0,waypoint:0}))};
}
export function isWireSwarm(value:unknown):value is WireSwarm {
  if(!value||typeof value!=='object')return false;const s=value as Record<string,unknown>;
  const tuple=(v:unknown,n:number):v is number[]=>Array.isArray(v)&&v.length===n&&v.every(x=>typeof x==='number'&&Number.isFinite(x));
  if(!tuple(s.core,2)||s.core[0]!<0||s.core[0]!>s.core[1]!||s.core[1]!<=0)return false;
  if(!['wave','spawned','kills','elites'].every(k=>Number.isSafeInteger(s[k])&&Number(s[k])>=0)||Number(s.wave)<1||Number(s.wave)>10)return false;
  return Array.isArray(s.enemies)&&s.enemies.length<=MAX_SWARM_ENEMIES&&s.enemies.every(e=>tuple(e,12)&&Number.isSafeInteger(e[0])&&Number.isInteger(e[1])&&e[1]!>=0&&e[1]!<3&&e[6]!>=0&&e[7]!>0&&e[6]!<=e[7]!)&&new Set(s.enemies.map(e=>e[0])).size===s.enemies.length;
}
