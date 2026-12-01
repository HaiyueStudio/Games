import { WEAPONS, type Command, type Fighter, type Match, type CombatEvent, type Grenade, type Trace, type Blast } from '../rules/model';
import { MAPS, type MapId } from '../maps/maps';
import { isWireSwarm, type WireSwarm } from './swarm';
import { GRENADE_TYPES, GRENADE_ORDER, MAX_SMOKES, MAX_GRENADES, SMOKE_SECONDS, type SmokeCloud } from '../rules/utilities';

export const PROTOCOL_VERSION=3, SNAPSHOT_HZ=20, INPUT_TTL_MS=250, RECONNECT_GRACE_MS=30000;
export type JoinRequest={type:'join';version:3;room:string;name:string;map:MapId;token?:string};
export type ClientMessage=JoinRequest|{type:'input';seq:number;command:Command}|{type:'control';ai:boolean}|{type:'pause';paused:boolean}|{type:'release'}|{type:'leave'}|{type:'ping';time:number};
export type WireFighter={
  id:number;n:string;t:0|1;c:'ai'|'external';p:[number,number,number];v:number;a:[number,number];h:[number,number];w:keyof typeof WEAPONS;
  u:[number,number,number,number,number];m:[number,number,number,number,number,number];k:[number,number];s:[number,number,number,number,number,number,number,number,number,number];f:number;
};
export type StateFrame={type:'state';version:3;room:string;epoch:number;tick:number;ack:number;map:MapId;time:number;remaining:number;phase:'playing'|'finished';paused?:boolean;scores:[number,number];winner:Match['winner'];players:number;goal:number;fighters:WireFighter[];swarm:WireSwarm|null;grenades:Grenade[];smokes:SmokeCloud[];traces:Trace[];blasts:Blast[];feed:Match['feed'];events:{id:number;event:CombatEvent}[];nextRoundIn:number};
export type ServerMessage=StateFrame|{type:'welcome';version:3;room:string;playerId:number;token:string;tickHz:60;snapshotHz:20}|{type:'error';code:string;message:string}|{type:'pong';time:number}|{type:'shutdown';message:string};
export class ProtocolError extends Error { readonly code:string;constructor(code:string,message:string){super(message);this.name='ProtocolError';this.code=code;} }
export const record=(v:unknown):v is Record<string,unknown>=>typeof v==='object'&&v!==null&&!Array.isArray(v);
const finite=(v:unknown):v is number=>typeof v==='number'&&Number.isFinite(v);
export function roomCode(value:unknown):string {
  if(typeof value!=='string'||!/^[A-Z0-9_-]{1,16}$/i.test(value.trim()))throw new ProtocolError('BAD_ROOM','Room code must contain 1-16 letters, digits, _ or -.');
  return value.trim().toUpperCase();
}
export function playerName(value:unknown):string {
  if(typeof value!=='string')throw new ProtocolError('BAD_NAME','Player name must be text.');
  const clean=Array.from(value.normalize('NFC')).filter(c=>c.codePointAt(0)!>=32&&c.codePointAt(0)!==127).join('').trim();
  return Array.from(clean).slice(0,16).join('')||'PLAYER';
}
export function parseCommand(value:unknown):Command {
  if(!record(value))throw new ProtocolError('BAD_INPUT','Command must be an object.');
  const allowed=['forward','strafe','yaw','pitch','fire','reload','grenade','jump','crouch','sprint','aim','weapon','grenadeKind'];
  if(Object.keys(value).some(k=>!allowed.includes(k)))throw new ProtocolError('BAD_INPUT','Only control inputs are accepted.');
  const result:Command={};
  for(const key of ['forward','strafe','yaw','pitch'] as const)if(value[key]!==undefined){
    const n=value[key];if(!finite(n)||Math.abs(n)>1e6)throw new ProtocolError('BAD_INPUT',`Invalid ${key}.`);
    result[key]=key==='yaw'?Math.atan2(Math.sin(n),Math.cos(n)):Math.max(key==='pitch'?-1.45:-1,Math.min(key==='pitch'?1.45:1,n));
  }
  for(const key of ['fire','reload','grenade','jump','crouch','sprint','aim'] as const)if(value[key]!==undefined){if(typeof value[key]!=='boolean')throw new ProtocolError('BAD_INPUT',`Invalid ${key}.`);result[key]=value[key];}
  if(value.weapon!==undefined){if(typeof value.weapon!=='string'||!Object.hasOwn(WEAPONS,value.weapon))throw new ProtocolError('BAD_INPUT','Invalid weapon.');result.weapon=value.weapon as keyof typeof WEAPONS;}
  if(value.grenadeKind!==undefined){if(typeof value.grenadeKind!=='string'||!Object.hasOwn(GRENADE_TYPES,value.grenadeKind))throw new ProtocolError('BAD_INPUT','Invalid grenade type.');result.grenadeKind=value.grenadeKind as keyof typeof GRENADE_TYPES;}
  return result;
}
export function parseClientMessage(value:unknown):ClientMessage {
  if(!record(value))throw new ProtocolError('BAD_MESSAGE','Expected an object.');
  if(value.type==='join'){
    if(value.version!==PROTOCOL_VERSION)throw new ProtocolError('VERSION_MISMATCH','Reload the game: protocol version mismatch.');
    if(typeof value.map!=='string'||!Object.hasOwn(MAPS,value.map))throw new ProtocolError('BAD_MAP','Unknown map.');
    if(value.token!==undefined&&(typeof value.token!=='string'||!/^[A-Za-z0-9_-]{32,64}$/.test(value.token)))throw new ProtocolError('BAD_TOKEN','Invalid reconnect token.');
    return {type:'join',version:3,room:roomCode(value.room),name:playerName(value.name),map:value.map as MapId,...(typeof value.token==='string'?{token:value.token}:{})};
  }
  if(value.type==='input'){
    if(!Number.isSafeInteger(value.seq)||Number(value.seq)<1)throw new ProtocolError('BAD_SEQUENCE','Sequence must be a positive safe integer.');
    return {type:'input',seq:Number(value.seq),command:parseCommand(value.command)};
  }
  if(value.type==='control'&&typeof value.ai==='boolean')return {type:'control',ai:value.ai};
  if(value.type==='pause'&&typeof value.paused==='boolean')return {type:'pause',paused:value.paused};
  if(value.type==='release')return {type:'release'};
  if(value.type==='leave')return {type:'leave'};
  if(value.type==='ping'&&finite(value.time))return {type:'ping',time:value.time};
  throw new ProtocolError('BAD_MESSAGE','Unknown message.');
}
const rounded=(n:number)=>Math.round(n*1000)/1000;
export function encodeFighter(p:Fighter):WireFighter {
  return {id:p.id,n:p.name,t:p.team,c:p.controller==='ai'?'ai':'external',p:[rounded(p.pos.x),rounded(p.pos.y),rounded(p.pos.z)],v:rounded(p.vy),a:[rounded(p.yaw),rounded(p.pitch)],h:[rounded(p.hp),rounded(p.armor)],w:p.weapon,
    u:[p.flashbangs,p.smokeGrenades,GRENADE_ORDER.indexOf(p.utility),rounded(p.flash),rounded(p.flashStrength)],m:[p.ammo.rifle.clip,p.ammo.rifle.reserve,p.ammo.pistol.clip,p.ammo.pistol.reserve,p.ammo.sniper.clip,p.ammo.sniper.reserve],k:[p.kills,p.deaths],
    s:[p.cooldown,p.reload,p.switching,p.grenades,p.respawn,p.protection,p.recoil,p.muzzle,p.hit,p.damageFlash].map(rounded) as WireFighter['s'],f:Number(p.alive)|Number(p.crouch)<<1|Number(p.aiming)<<2|Number(p.moving)<<3};
}
export function decodeFighter(w:WireFighter,p:Fighter):void {
  p.name=w.n;p.team=w.t;p.controller=w.c;p.pos={x:w.p[0],y:w.p[1],z:w.p[2]};p.vy=w.v;p.yaw=w.a[0];p.pitch=w.a[1];p.hp=w.h[0];p.armor=w.h[1];p.weapon=w.w;
  [p.flashbangs,p.smokeGrenades]=w.u;p.utility=GRENADE_ORDER[w.u[2]]!;p.flash=w.u[3];p.flashStrength=w.u[4];
  p.ammo={rifle:{clip:w.m[0],reserve:w.m[1]},pistol:{clip:w.m[2],reserve:w.m[3]},sniper:{clip:w.m[4],reserve:w.m[5]}};p.kills=w.k[0];p.deaths=w.k[1];
  [p.cooldown,p.reload,p.switching,p.grenades,p.respawn,p.protection,p.recoil,p.muzzle,p.hit,p.damageFlash]=w.s;p.alive=!!(w.f&1);p.crouch=!!(w.f&2);p.aiming=!!(w.f&4);p.moving=!!(w.f&8);
}
function numbers(value:unknown,length:number):value is number[]{return Array.isArray(value)&&value.length===length&&value.every(finite);}
export function isStateFrame(value:unknown):value is StateFrame {
  if(!record(value)||value.type!=='state'||value.version!==PROTOCOL_VERSION||!Object.hasOwn(MAPS,String(value.map))||!['playing','finished'].includes(String(value.phase)))return false;
  if(value.map==='swarm-outpost'?!isWireSwarm(value.swarm):value.swarm!==null)return false;
  if(value.paused!==undefined&&typeof value.paused!=='boolean')return false;
  if(!['epoch','tick','ack','time','remaining','goal','players','nextRoundIn'].every(k=>finite(value[k]))||!numbers(value.scores,2)||!Array.isArray(value.fighters)||value.fighters.length!==10)return false;
  if(!value.fighters.every((p:unknown,i:number)=>record(p)&&p.id===i&&typeof p.n==='string'&&p.n.length<=32&&(p.t===0||p.t===1)&&['ai','external'].includes(String(p.c))&&Object.hasOwn(WEAPONS,String(p.w))&&finite(p.v)&&finite(p.f)&&numbers(p.p,3)&&numbers(p.a,2)&&numbers(p.h,2)&&numbers(p.m,6)&&numbers(p.u,5)&&Number.isInteger(p.u[2])&&p.u[2]!>=0&&p.u[2]!<3&&p.u[3]!>=0&&p.u[3]!<=4.5&&p.u[4]!>=0&&p.u[4]!<=1&&numbers(p.k,2)&&numbers(p.s,10)))return false;
  const vector=(v:unknown)=>record(v)&&['x','y','z'].every(k=>finite(v[k]));
  if(!Array.isArray(value.smokes)||value.smokes.length>MAX_SMOKES||!value.smokes.every(c=>record(c)&&Number.isSafeInteger(c.id)&&vector(c.pos)&&finite(c.age)&&c.age>=0&&c.age<SMOKE_SECONDS))return false;
  if(!Array.isArray(value.grenades)||value.grenades.length>MAX_GRENADES||!value.grenades.every(g=>record(g)&&(g.kind===undefined||typeof g.kind==='string'&&Object.hasOwn(GRENADE_TYPES,g.kind))))return false;
  return ['grenades','traces','blasts','feed','events'].every(k=>Array.isArray(value[k])&&(value[k] as unknown[]).length<=128);
}
