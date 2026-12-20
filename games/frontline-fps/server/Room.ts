import { encodeSwarm } from '../network/swarm';
import { randomBytes } from 'node:crypto';
import { createMatch, tick, STEP, type Match, type Command } from '../rules/model';
import type { MapId } from '../maps/maps';
import { encodeFighter, PROTOCOL_VERSION, INPUT_TTL_MS, ProtocolError, RECONNECT_GRACE_MS, type JoinRequest, type StateFrame, type ServerMessage } from '../network/protocol';

export type Peer={send(message:ServerMessage):void;close(code:number,reason:string):void};
type Seat={token:string;id:number;name:string;peer:Peer|null;expires:number;received:number;ack:number;eventCursor:number;queue:{seq:number;command:Command}[];held:Command;lastInput:number;ai:boolean;paused:boolean};
const heldCommand=(c:Command):Command=>{const result={...c};delete result.grenade;delete result.jump;delete result.reload;delete result.weapon;delete result.grenadeKind;return result;};
export class Room {
  readonly id:string;readonly map:MapId;private seed:number;private now:()=>number;
  match:Match;
  epoch=1;tickNumber=0;eventSerial=0;emptySince:number|null=null;finishedAt:number|null=null;
  readonly seats=new Map<string,Seat>();
  private events:StateFrame['events']=[];
  constructor(id:string,map:MapId,seed:number,now:()=>number=Date.now){this.id=id;this.map=map;this.seed=seed;this.now=now;this.match=this.fresh();}
  private fresh():Match {const m=createMatch(this.map,this.seed++);m.phase='playing';for(const p of m.fighters)p.controller='ai';return m;}
  get players():number{return [...this.seats.values()].filter(s=>s.peer!==null).length;}
  private syncPause():void{if(this.match.phase!=='finished')this.match.phase=this.players===1&&[...this.seats.values()].some(s=>s.peer&&s.paused)?'paused':'playing';}
  private resetController(seat:Seat):void {const p=this.match.fighters[seat.id]!;p.controller=seat.peer&&!seat.ai?'external':'ai';p.name=seat.name;p.path=[];p.target=-1;p.think=0;delete p.hitBearing;}
  join(request:JoinRequest,peer:Peer):{token:string;id:number} {
    this.expire();let seat:Seat|undefined;
    if(request.token){seat=this.seats.get(request.token);if(!seat)throw new ProtocolError('SESSION_EXPIRED','Reconnect window expired. Join again.');if(seat.peer&&seat.peer!==peer)seat.peer.close(4001,'Session resumed elsewhere');}
    else {
      const occupied=new Set([...this.seats.values()].map(s=>s.id)),counts=[0,0];for(const s of this.seats.values())counts[this.match.fighters[s.id]!.team]!++;
      const team=counts[0]!<=counts[1]!?0:1;
      const fighter=this.match.fighters.find(p=>p.team===team&&!occupied.has(p.id))??this.match.fighters.find(p=>!occupied.has(p.id));
      if(!fighter)throw new ProtocolError('ROOM_FULL','Room is full; disconnected players retain their seats briefly.');
      seat={token:randomBytes(24).toString('base64url'),id:fighter.id,name:request.name,peer:null,expires:0,received:0,ack:0,eventCursor:this.eventSerial,queue:[],held:{},lastInput:0,ai:false,paused:false};this.seats.set(seat.token,seat);
    }
    seat.peer=peer;seat.paused=false;seat.expires=0;seat.queue=[];seat.held={};seat.received=seat.ack;seat.eventCursor=this.eventSerial;seat.lastInput=0;this.emptySince=null;this.resetController(seat);this.syncPause();
    peer.send({type:'welcome',version:PROTOCOL_VERSION,room:this.id,playerId:seat.id,token:seat.token,tickHz:60,snapshotHz:20});peer.send(this.frame(seat));return {token:seat.token,id:seat.id};
  }
  input(token:string,peer:Peer,seq:number,command:Command):void {
    const s=this.owned(token,peer);if(seq<=s.received)return;
    if(s.paused){s.received=s.ack=seq;return;}
    if(s.queue.length>=30)throw new ProtocolError('INPUT_OVERFLOW','Too many queued inputs.');
    s.received=seq;s.lastInput=this.now();s.queue.push({seq,command});
  }
  control(token:string,peer:Peer,ai:boolean):void {const s=this.owned(token,peer);s.ai=ai;s.queue=[];s.held={};this.resetController(s);}
  release(token:string,peer:Peer):void {const s=this.owned(token,peer);s.queue=[];s.held={};s.ack=s.received;}
  pause(token:string,peer:Peer,paused:boolean):void{const s=this.owned(token,peer);s.paused=paused;this.release(token,peer);const p=this.match.fighters[s.id]!;p.moving=p.aiming=false;this.syncPause();this.broadcast();}
  leave(token:string,peer:Peer):void {const s=this.owned(token,peer);this.disconnect(token,peer);s.expires=this.now();this.expire();peer.close(1000,'Left room');}
  private owned(token:string,peer:Peer):Seat {const s=this.seats.get(token);if(!s||s.peer!==peer)throw new ProtocolError('NOT_JOINED','Join a room first.');return s;}
  disconnect(token:string,peer:Peer):void {
    const s=this.seats.get(token);if(!s||s.peer!==peer)return;s.peer=null;s.paused=false;s.expires=this.now()+RECONNECT_GRACE_MS;s.queue=[];s.held={};this.resetController(s);this.syncPause();
    if(this.players===0)this.emptySince=this.now();else this.broadcast();
  }
  expire():void {for(const [token,s] of this.seats)if(!s.peer&&s.expires<=this.now()){this.seats.delete(token);const p=this.match.fighters[s.id]!;p.name=`${p.team===0?'ALPHA':'BRAVO'} ${p.id%5+1}`;p.controller='ai';}}
  advance():void {
    if(this.players===0)return;
    this.syncPause();
    if(this.match.phase==='paused'){this.match.events=[];this.tickNumber++;return;}
    if(this.match.phase==='finished'){
      this.finishedAt??=this.now();if(this.now()-this.finishedAt<10000)return;
      this.match=this.fresh();this.epoch++;this.events=[];this.finishedAt=null;for(const s of this.seats.values()){s.queue=[];s.held={};this.resetController(s);}
      this.syncPause();if(this.match.phase==='paused'){this.tickNumber++;return;}
    }
    const commands=new Map<number,Command>();
    for(const s of this.seats.values()){
      if(!s.peer||s.ai||s.paused)continue;
      if(this.now()-s.lastInput>INPUT_TTL_MS){s.queue=[];s.held={};s.ack=s.received;commands.set(s.id,{});continue;}
      const queued=s.queue.splice(0),next=queued.at(-1);
      if(next){
        s.ack=next.seq;s.held=heldCommand(next.command);const command={...next.command};
        for(const entry of queued){for(const action of ['fire','grenade','jump','reload'] as const)if(entry.command[action])command[action]=true;if(entry.command.weapon)command.weapon=entry.command.weapon;if(entry.command.grenadeKind)command.grenadeKind=entry.command.grenadeKind;}
        commands.set(s.id,command);
      }
      else commands.set(s.id,this.now()-s.lastInput<=INPUT_TTL_MS?s.held:{});
    }
    // A paused AI-controlled seat keeps its mode, but receives no bot decisions until resumed.
    const heldBots=[...this.seats.values()].filter(s=>s.peer&&s.paused&&this.match.fighters[s.id]!.controller==='ai').map(s=>this.match.fighters[s.id]!);
    for(const p of heldBots)p.controller='external';
    try{tick(this.match,commands,STEP);}finally{for(const p of heldBots)p.controller='ai';}this.tickNumber++;
    for(const event of this.match.events)this.events.push({id:++this.eventSerial,event});this.events=this.events.slice(-64);
    if(this.match.phase==='finished')this.finishedAt=this.now();
  }
  frame(seat?:Seat):StateFrame {
    const m=this.match;return {type:'state',version:PROTOCOL_VERSION,room:this.id,epoch:this.epoch,tick:this.tickNumber,ack:seat?.ack??0,map:m.map.id,time:m.time,remaining:m.remaining,phase:m.phase==='finished'?'finished':'playing',paused:m.phase==='paused',scores:[...m.scores],winner:m.winner,players:this.players,goal:m.goal,
      fighters:m.fighters.map(encodeFighter),swarm:encodeSwarm(m.swarm),grenades:m.grenades,smokes:m.smokes,traces:m.traces,blasts:m.blasts,feed:m.feed,events:this.events,nextRoundIn:this.finishedAt===null?0:Math.max(0,10-(this.now()-this.finishedAt)/1000)};
  }
  broadcast():void {const base=this.frame();for(const s of this.seats.values())if(s.peer){s.peer.send({...base,ack:s.ack,events:base.events.filter(e=>e.id>s.eventCursor)});s.eventCursor=this.eventSerial;}}
  close():void {for(const s of this.seats.values()){s.peer?.send({type:'shutdown',message:'Server restarting. Reconnect shortly.'});s.peer?.close(1012,'Server restarting');}this.seats.clear();}
}
