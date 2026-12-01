import { createMatch, moveFighter, STEP, type Match, type Command, type Controller, type CombatEvent } from '../rules/model';
import { decodeSwarm } from './swarm';
import type { MapId } from '../maps/maps';
import { PROTOCOL_VERSION, decodeFighter, isStateFrame, parseCommand, playerName, roomCode, type StateFrame, type ClientMessage } from './protocol';

export type ConnectionOptions={url:string;room:string;name:string;map:MapId};
export type ConnectionStatus={active:boolean;connected:boolean;state:'offline'|'connecting'|'connected'|'reconnecting'|'error';message:string;room:string;playerId:number;players:number;roomPaused:boolean;ping:number;pending:number;epoch:number;tick:number;ack:number;nextRoundIn:number};
type Pose={x:number;y:number;z:number;yaw:number;pitch:number};
type Callbacks={match(match:Match,id:number,reset:boolean,respawn:boolean):void;status(status:ConnectionStatus):void;events(events:CombatEvent[]):void};
export class NetworkClient {
  private callbacks:Callbacks;
  private socket:WebSocket|null=null;
  private options:ConnectionOptions|null=null;
  private token='';private attempt=0;private generation=0;private sequence=0;private lastEvent=0;private latestTick=-1;
  private pending:{seq:number;command:Command}[]=[];private model:Match|null=null;private localMode:Controller='human';
  private paused=true;
  private retry:number|undefined;private pingTimer:number|undefined;private deadline:number|undefined;
  private resolveJoin:(()=>void)|null=null;private rejectJoin:((reason:Error)=>void)|null=null;
  private poses=new Map<number,{from:Pose;to:Pose}>();private receivedAt=0;
  private info:ConnectionStatus={active:false,connected:false,state:'offline',message:'本机模式',room:'',playerId:0,players:0,roomPaused:false,ping:0,pending:0,epoch:0,tick:0,ack:0,nextRoundIn:0};
  constructor(callbacks:Callbacks){this.callbacks=callbacks;}
  get active(){return this.info.active;}
  get connected(){return this.info.connected;}
  get playerId(){return this.info.playerId;}
  snapshot():ConnectionStatus{return {...this.info,pending:this.pending.length};}
  private status(state:ConnectionStatus['state'],message:string):void{this.info={...this.info,state,message,connected:state==='connected'};this.callbacks.status(this.snapshot());}
  async connect(options:ConnectionOptions):Promise<void>{
    const url=new URL(options.url);if(!['ws:','wss:'].includes(url.protocol)||url.username||url.password||url.hash)throw Error('请输入有效的 ws:// 或 wss:// 服务器地址');
    if(location.protocol==='https:'&&url.protocol!=='wss:')throw Error('HTTPS 页面需要使用 wss:// 服务器地址');
    const parsed={...options,url:url.href,room:roomCode(options.room),name:playerName(options.name)};
    this.disconnect();this.options=parsed;this.info={...this.info,active:true,room:parsed.room};this.localMode='human';this.attempt=0;
    return new Promise<void>((resolve,reject)=>{this.resolveJoin=resolve;this.rejectJoin=reject;this.deadline=window.setTimeout(()=>this.fail('连接超时，请检查服务器地址后重试'),90000);this.open();});
  }
  private open():void{
    if(!this.options||!this.active)return;
    const generation=this.generation,options=this.options;this.status(this.attempt?'reconnecting':'connecting',this.attempt?'正在重新连接服务器':'正在连接服务器，首次唤醒可能需要一分钟');
    const ws=new WebSocket(options.url);this.socket=ws;
    ws.onopen=()=>{if(generation!==this.generation)return;this.send({type:'join',version:PROTOCOL_VERSION,room:options.room,name:options.name,map:options.map,...(this.token?{token:this.token}:{})});};
    ws.onmessage=event=>{
      if(generation!==this.generation||typeof event.data!=='string')return;
      try {
        const message:unknown=JSON.parse(event.data);
        if(!message||typeof message!=='object')throw Error('无效的服务器消息');
        const data=message as Record<string,unknown>;
        if(data.type==='welcome'){
          if(data.version!==PROTOCOL_VERSION||!Number.isInteger(data.playerId)||Number(data.playerId)<0||Number(data.playerId)>9||typeof data.token!=='string')throw Error('客户端与服务器版本不一致');
          this.token=data.token;this.info.playerId=Number(data.playerId);this.latestTick=-1;this.pending=[];this.sequence=0;return;
        }
        if(data.type==='state'){
          if(!isStateFrame(data))throw Error('无效的战场状态');const first=!this.connected;this.accept(data);
          this.attempt=0;this.status('connected',`已连接房间 ${data.room}`);clearTimeout(this.deadline);this.deadline=undefined;this.resolveJoin?.();this.resolveJoin=null;this.rejectJoin=null;
          if(first)this.send({type:'pause',paused:this.paused});
          if(this.pingTimer===undefined){this.send({type:'ping',time:Date.now()});this.pingTimer=window.setInterval(()=>this.send({type:'ping',time:Date.now()}),5000);}return;
        }
        if(data.type==='pong'&&typeof data.time==='number'){this.info.ping=Math.max(0,Date.now()-data.time);return;}
        if(data.type==='shutdown'){this.status('reconnecting','服务器正在重启');return;}
        if(data.type==='error'){
          if(data.code==='SESSION_EXPIRED'){this.token='';this.latestTick=-1;return;}
          if(['SERVER_FULL','ROOM_FULL','VERSION_MISMATCH','BAD_ROOM','BAD_NAME','BAD_MAP'].includes(String(data.code))){this.fail(typeof data.message==='string'?data.message:'加入房间失败');return;}
          throw Error(typeof data.message==='string'?data.message:'联机协议错误');
        }
      } catch(error){this.fail(String(error instanceof Error?error.message:error));}
    };
    ws.onerror=()=>{/* close handles bounded reconnect and user-visible status */};
    ws.onclose=event=>{
      if(generation!==this.generation||!this.active)return;
      clearInterval(this.pingTimer);this.pingTimer=undefined;this.pending=[];
      if(event.code===4001){this.fail('此玩家已在另一连接中重新加入');return;}
      if(++this.attempt>12){this.fail('连接中断，请重新加入房间');return;}
      this.status('reconnecting','连接中断，正在重连');this.retry=window.setTimeout(()=>this.open(),Math.min(8000,500*2**(this.attempt-1)));
    };
  }
  private accept(frame:StateFrame):void{
    const reset=!this.model||this.model.map.id!==frame.map||this.info.epoch!==frame.epoch;
    if(!reset&&frame.tick<=this.latestTick)return;
    if(reset){this.model=createMatch(frame.map);this.pending=[];this.lastEvent=0;this.poses.clear();}
    const m=this.model!,id=this.playerId,wasAlive=m.fighters[id]!.alive;this.receivedAt=performance.now();this.latestTick=frame.tick;
    this.info={...this.info,players:frame.players,roomPaused:!!frame.paused,epoch:frame.epoch,tick:frame.tick,ack:frame.ack,nextRoundIn:frame.nextRoundIn};this.sequence=Math.max(this.sequence,frame.ack);
    m.time=frame.time;m.remaining=frame.remaining;m.phase=frame.phase;m.scores=frame.scores;m.winner=frame.winner;m.goal=frame.goal;
    m.swarm=decodeSwarm(frame.swarm,m.swarm);m.grenades=frame.grenades;m.smokes=frame.smokes;m.traces=frame.traces;m.blasts=frame.blasts;m.feed=frame.feed;
    for(const wire of frame.fighters){
      const p=m.fighters[wire.id]!,from={...p.pos,yaw:p.yaw,pitch:p.pitch};decodeFighter(wire,p);
      if(p.id===id){if(p.controller!=='ai')p.controller=this.localMode;continue;}
      const to={...p.pos,yaw:p.yaw,pitch:p.pitch};this.poses.set(p.id,{from:reset||frame.paused||Math.hypot(from.x-to.x,from.z-to.z)>4?to:from,to});
    }
    this.pending=this.pending.filter(c=>c.seq>frame.ack);const local=m.fighters[id]!;
    for(const entry of this.pending)if(local.alive&&local.controller!=='ai')moveFighter(m.map,local,entry.command,STEP);
    this.callbacks.match(m,id,reset,!wasAlive&&local.alive);
    const events=frame.events.filter(e=>e.id>this.lastEvent);if(events.length)this.lastEvent=events.at(-1)!.id;
    m.events=events.map(e=>e.event);
    if(!reset)this.callbacks.events(events.map(e=>e.event));
  }
  update():void{
    if(!this.model)return;const alpha=Math.min(1,(performance.now()-this.receivedAt)/(1000/20));
    for(const [id,{from,to}] of this.poses){const p=this.model.fighters[id]!;p.pos={x:from.x+(to.x-from.x)*alpha,y:from.y+(to.y-from.y)*alpha,z:from.z+(to.z-from.z)*alpha};p.yaw=from.yaw+Math.atan2(Math.sin(to.yaw-from.yaw),Math.cos(to.yaw-from.yaw))*alpha;p.pitch=from.pitch+(to.pitch-from.pitch)*alpha;}
  }
  submit(command:Command):void{
    if(!this.connected||!this.model||this.paused)return;const safe=parseCommand(command),seq=++this.sequence;
    if(this.pending.length>=120){this.socket?.close(1013,'Network backlog');return;}
    this.pending.push({seq,command:safe});this.send({type:'input',seq,command:safe});const p=this.model.fighters[this.playerId]!;
    if(p.alive&&p.controller!=='ai')moveFighter(this.model.map,p,safe,STEP);
  }
  control(controller:Controller):void{this.localMode=controller==='ai'?'human':controller;this.pending=[];if(this.model)this.model.fighters[this.playerId]!.controller=controller;this.send({type:'control',ai:controller==='ai'});}
  release():void{this.pending=[];if(this.connected)this.send({type:'release'});}
  pause(paused:boolean):void{this.paused=paused;this.pending=[];if(this.connected)this.send({type:'pause',paused});}
  private send(message:ClientMessage):void{if(this.socket?.readyState===WebSocket.OPEN&&this.socket.bufferedAmount<65536)this.socket.send(JSON.stringify(message));}
  private fail(message:string):void{const reject=this.rejectJoin;this.rejectJoin=null;this.disconnect(false);this.info.active=true;this.status('error',message);reject?.(new Error(message));}
  disconnect(notify=true):void{
    if(this.connected)this.send({type:'leave'});
    this.generation++;clearTimeout(this.retry);clearInterval(this.pingTimer);clearTimeout(this.deadline);this.retry=undefined;this.pingTimer=undefined;this.deadline=undefined;
    const ws=this.socket;this.socket=null;if(ws){ws.onclose=null;ws.onmessage=null;ws.onerror=null;ws.onopen=null;ws.close();}
    this.rejectJoin?.(new DOMException('连接已结束','AbortError'));this.rejectJoin=null;this.resolveJoin=null;this.pending=[];this.token='';this.model=null;this.latestTick=-1;this.sequence=0;this.poses.clear();
    this.paused=true;this.info={active:false,connected:false,state:'offline',message:'本机模式',room:'',playerId:0,players:0,roomPaused:false,ping:0,pending:0,epoch:0,tick:0,ack:0,nextRoundIn:0};if(notify)this.callbacks.status(this.snapshot());
  }
}
