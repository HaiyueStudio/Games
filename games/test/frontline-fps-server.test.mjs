import test from 'node:test';
import assert from 'node:assert/strict';
import {registerHooks} from 'node:module';
import {once} from 'node:events';
import {WebSocket} from 'ws';
const hook=registerHooks({resolve(s,c,n){return n(c.parentURL?.includes('/frontline-fps/')&&!c.parentURL.includes('/node_modules/')&&s.startsWith('.')&&!/\.[a-z]+$/i.test(s)?`${s}.ts`:s,c);}});
const {Room}=await import('../frontline-fps/server/Room.ts');
const {createGameServer}=await import('../frontline-fps/server/GameServer.ts');
const {parseClientMessage,parseCommand,isStateFrame,decodeFighter,encodeFighter}=await import('../frontline-fps/network/protocol.ts');
const {createMatch,STEP}=await import('../frontline-fps/rules/model.ts');
const {workspaceBuildStages}=await import('../../scripts/workspace-build.mjs');hook.deregister();
const join=(room='TEST',name='ALICE',token)=>({type:'join',version:3,room,name,map:'ice-arena',...(token?{token}:{})});
const peer=()=>({messages:[],closed:[],send(m){this.messages.push(structuredClone(m));},close(...args){this.closed.push(args);}});
const wait=ms=>new Promise(done=>setTimeout(done,ms));
async function until(fn,label){for(let n=0;n<300;n++){const v=await fn();if(v)return v;await wait(10);}throw Error(`Timeout: ${label}`);}
async function connect(url){
  const ws=new WebSocket(url),messages=[];ws.on('message',b=>{messages.push(JSON.parse(b.toString()));if(messages.length>256)messages.shift();});ws.on('error',()=>{});await once(ws,'open');
  return {ws,messages,send:m=>ws.send(JSON.stringify(m)),next:fn=>until(()=>messages.findLast(fn),'WebSocket message')};
}
async function fixture(t,options={}){const server=createGameServer({port:0,host:'127.0.0.1',...options}),address=await server.listen(),clients=[];t.after(async()=>{for(const c of clients)c.ws.terminate();await server.close();});return {server,address,client:async()=>{const c=await connect(address.url.replace('http:','ws:')+'/ws');clients.push(c);return c;}};}

test('protocol validates version, room names, finite controls and rejects client-owned game state',()=>{
  assert.equal(parseClientMessage(join('abc')).room,'ABC');assert.deepEqual(parseCommand({forward:99,strafe:-9,pitch:9}),{forward:1,strafe:-1,pitch:1.45});
  for(const value of [null,[],{type:'join',...join(),version:1},{...join(),room:'../etc'},{type:'input',seq:0,command:{}},{type:'input',seq:1,command:{hp:999}},{type:'input',seq:1,command:{yaw:Infinity}},{type:'input',seq:1,command:{weapon:'constructor'}},{type:'snapshot',scores:[99,0]}])assert.throws(()=>parseClientMessage(value));
});
test('rooms allocate opposing teams, fill unoccupied slots with bots, and retain independent identities',()=>{
  const r=new Room('A','ice-arena',42),a=peer(),b=peer(),sa=r.join(join(),a),sb=r.join(join('A','BOB'),b);
  assert.equal(sa.id,0);assert.equal(sb.id,5);assert.notEqual(sa.token,sb.token);assert.equal(r.players,2);assert.equal(r.match.fighters.filter(p=>p.controller==='ai').length,8);
  assert.equal(a.messages[0].type,'welcome');assert.ok(isStateFrame(r.frame()));assert.equal(r.frame().fighters[5].n,'BOB');
});

test('outpost rooms allocate cooperative seats, serialize real enemies without navigation internals and retain the objective on reconnect',()=>{
  const request={...join('OUTPOST'),map:'swarm-outpost'},r=new Room('OUTPOST','swarm-outpost',42,()=>0),a=peer(),b=peer(),sa=r.join(request,a),sb=r.join({...request,name:'BOB'},b);
  assert.notEqual(sa.id,sb.id);assert.ok(r.match.fighters.every(f=>f.team===0));for(let i=0;i<180;i++)r.advance();const frame=r.frame();assert.ok(isStateFrame(frame));assert.ok(frame.swarm.enemies.length>0);assert.ok(!JSON.stringify(frame.swarm).includes('paths'));r.match.swarm.core.hp=1500;
  r.disconnect(sa.token,a);const c=peer();r.join({...request,token:sa.token},c);assert.equal(c.messages.at(-1).swarm.core[0],1500);assert.ok(c.messages.at(-1).swarm.enemies.length>0);assert.equal(isStateFrame({...frame,swarm:{...frame.swarm,enemies:Array(100).fill(frame.swarm.enemies[0])}}),false);
  r.leave(sb.token,b);r.pause(sa.token,c,true);const before=JSON.stringify(r.frame().swarm);for(let i=0;i<90;i++)r.advance();assert.equal(JSON.stringify(r.frame().swarm),before);
});

test('utility inputs and authoritative flash/smoke snapshots round-trip, reconnect and freeze in a solo room',()=>{
  const r=new Room('UTIL','ice-arena',42,()=>0),a=peer(),s=r.join(join('UTIL'),a),p=r.match.fighters[s.id];
  assert.deepEqual(parseCommand({grenade:true,grenadeKind:'flash'}),{grenade:true,grenadeKind:'flash'});assert.throws(()=>parseCommand({grenadeKind:'constructor'}));assert.throws(()=>parseCommand({smokes:[]}));
  r.input(s.token,a,1,{grenadeKind:'flash',grenade:true});r.input(s.token,a,2,{});r.advance();assert.equal(r.match.grenades[0].kind,'flash');assert.equal(p.flashbangs,1);assert.equal(p.grenades,2);
  r.match.smokes.push({id:3,pos:{x:0,y:.1,z:7},age:2});p.flash=2;p.flashStrength=.8;p.utility='smoke';
  const frame=r.frame(),copy=createMatch().fighters[0];assert.equal(isStateFrame(frame),true);decodeFighter(frame.fighters[0],copy);assert.equal(copy.flash,2);assert.equal(copy.flashStrength,.8);assert.equal(copy.utility,'smoke');assert.equal(copy.flashbangs,1);
  assert.equal(isStateFrame({...frame,smokes:[{id:1,pos:{x:0,y:0,z:0},age:Infinity}]}),false);
  assert.equal(isStateFrame({...frame,grenades:[{kind:'constructor'}]}),false);
  r.pause(s.token,a,true);for(let i=0;i<90;i++)r.advance();assert.equal(r.match.smokes[0].age,2);assert.equal(p.flash,2);
  r.disconnect(s.token,a);const b=peer();r.join(join('UTIL','ALICE',s.token),b);assert.deepEqual(b.messages.at(-1).smokes,frame.smokes);assert.equal(b.messages.at(-1).fighters[0].u[3],2);
});
test('authoritative simulation clamps movement, acknowledges inputs and expires held/queued actions',()=>{
  let clock=0;const r=new Room('A','ice-arena',42,()=>clock),p=peer(),s=r.join(join(),p),f=r.match.fighters[s.id];
  const initial={...f.pos};r.input(s.token,p,1,parseCommand({forward:100,yaw:0}));r.advance();assert.equal(r.frame().ack,0);assert.equal(p.messages[1].ack,0);
  r.broadcast();assert.equal(p.messages.at(-1).ack,1);assert.ok(Math.abs(f.pos.z-initial.z)<=5.3*STEP+.001);
  r.input(s.token,p,2,{grenade:true});r.advance();assert.equal(f.grenades,1);assert.equal(r.match.grenades.length,1);
  clock=300;const stopped={...f.pos};for(let i=0;i<40;i++){r.advance();clock+=STEP*1000;}assert.equal(f.pos.z,stopped.z);assert.equal(f.grenades,1);
  r.input(s.token,p,2,{forward:1});r.advance();assert.equal(f.pos.z,stopped.z);
});

test('single-player room pause freezes every bot, projectile and timer and discards queued input before resuming',()=>{
  const r=new Room('PAUSE','ice-arena',42,()=>0),a=peer(),s=r.join(join('PAUSE'),a),p=r.match.fighters[s.id];
  r.match.grenades.push({id:1,owner:s.id,pos:{x:0,y:.2,z:6},vel:{x:1,y:2,z:0},fuse:1});r.input(s.token,a,1,{forward:1,fire:true});r.pause(s.token,a,true);
  const stable=()=>JSON.stringify({time:r.match.time,remaining:r.match.remaining,fighters:r.match.fighters,grenades:r.match.grenades,scores:r.match.scores,seed:r.match.seed}),before=stable(),tick=r.tickNumber;
  r.input(s.token,a,2,{forward:1,fire:true,grenade:true});for(let i=0;i<120;i++)r.advance();
  assert.equal(stable(),before);assert.equal(r.frame().paused,true);assert.ok(r.tickNumber>tick);assert.equal(r.match.phase,'paused');
  const pos={...p.pos};r.pause(s.token,a,false);r.advance();assert.equal(r.frame().paused,false);assert.ok(r.match.time>0);assert.ok(r.match.grenades[0].fuse<1);assert.deepEqual(p.pos,pos);assert.equal(p.ammo.rifle.clip,30);assert.equal(p.grenades,2);
  assert.deepEqual(parseClientMessage({type:'pause',paused:true}),{type:'pause',paused:true});assert.throws(()=>parseClientMessage({type:'pause',paused:'true'}));assert.equal(isStateFrame({...r.frame(),paused:1}),false);
});

test('bursty inputs coalesce to one simulation step without losing trigger pulses or weapon choices',()=>{
  const r=new Room('BURST','ice-arena',42,()=>0),a=peer(),s=r.join(join('BURST'),a),p=r.match.fighters[s.id],start={...p.pos};
  for(let seq=1;seq<=20;seq++)r.input(s.token,a,seq,{forward:1,fire:seq===1,grenade:seq===1});
  r.advance();r.broadcast();assert.equal(a.messages.at(-1).ack,20);assert.ok(Math.hypot(p.pos.x-start.x,p.pos.z-start.z)<=5.3*STEP+.001);assert.equal(p.ammo.rifle.clip,29);assert.equal(p.grenades,1);assert.equal(r.match.grenades.length,1);
  for(let i=0;i<12;i++)r.advance();assert.equal(p.ammo.rifle.clip,29,'releasing the trigger in the latest input must not leave automatic fire held');assert.equal(p.grenades,1);
  r.input(s.token,a,21,{weapon:'pistol'});r.input(s.token,a,22,{weapon:'sniper'});r.input(s.token,a,23,{});r.advance();assert.equal(p.weapon,'sniper');r.broadcast();assert.equal(a.messages.at(-1).ack,23);
  for(let seq=24;seq<74;seq++){r.input(s.token,a,seq,{forward:1});if(seq%5===0)r.advance();}r.advance();assert.ok(r.frame().time>0);assert.equal(r.seats.get(s.token).queue.length,0);
});

test('multiplayer pause stops the local AI-controlled seat while other actors continue; a remaining solo player can freeze the room',()=>{
  const r=new Room('MULTI','ice-arena',42,()=>0),a=peer(),b=peer(),sa=r.join(join('MULTI'),a),sb=r.join(join('MULTI','BOB'),b),p=r.match.fighters[sa.id];
  p.protection=100;r.control(sa.token,a,true);r.pause(sa.token,a,true);const before={pos:{...p.pos},clip:p.ammo.rifle.clip,grenades:p.grenades},others=r.match.fighters.map(f=>({...f.pos}));
  for(let i=0;i<60;i++)r.advance();assert.equal(r.frame().paused,false);assert.ok(r.match.time>.9);assert.deepEqual(p.pos,before.pos);assert.equal(p.ammo.rifle.clip,before.clip);assert.equal(p.grenades,before.grenades);assert.equal(p.controller,'ai');assert.ok(r.match.fighters.some((f,i)=>f.id!==sa.id&&Math.hypot(f.pos.x-others[i].x,f.pos.z-others[i].z)>.1));
  r.disconnect(sb.token,b);assert.equal(r.frame().paused,true);const time=r.match.time;for(let i=0;i<60;i++)r.advance();assert.equal(r.match.time,time);
  const c=peer();r.join(join('MULTI','BOB',sb.token),c);assert.equal(r.frame().paused,false);r.pause(sa.token,a,false);for(let i=0;i<60;i++)r.advance();assert.ok(r.match.time>time+.9);assert.equal(p.controller,'ai');assert.throws(()=>r.pause(sa.token,peer(),true),/Join a room first/);
});

test('real WebSocket solo pause is authoritative and sends fresh snapshots while simulation time stays frozen',async t=>{
  const f=await fixture(t),a=await f.client();a.send(join('SOLO'));await a.next(m=>m.type==='welcome');a.send({type:'pause',paused:true});const paused=await a.next(m=>m.type==='state'&&m.paused);
  await wait(180);const later=a.messages.findLast(m=>m.type==='state');assert.ok(later.tick>paused.tick);assert.equal(later.time,paused.time);assert.deepEqual(later.fighters,paused.fighters);
  a.send({type:'pause',paused:false});const resumed=await a.next(m=>m.type==='state'&&!m.paused&&m.time>paused.time);assert.ok(resumed.time>paused.time);
});
test('disconnect hands control to AI; reconnect preserves the seat, health and ammo, and rejects invalid tokens',()=>{
  let clock=1000;const r=new Room('A','ice-arena',42,()=>clock),a=peer(),s=r.join(join(),a);r.match.fighters[0].hp=37;r.match.fighters[0].ammo.rifle.clip=7;
  r.disconnect(s.token,a);assert.equal(r.players,0);assert.equal(r.match.fighters[0].controller,'ai');const time=r.match.time;r.advance();assert.equal(r.match.time,time);
  clock+=2000;const b=peer(),resumed=r.join(join('A','IGNORED',s.token),b);assert.equal(resumed.id,0);assert.equal(r.match.fighters[0].hp,37);assert.equal(r.match.fighters[0].ammo.rifle.clip,7);
  r.disconnect(s.token,b);clock+=31000;assert.throws(()=>r.join(join('A','X',s.token),peer()),/expired/);
});
test('AI handoff is scoped to a seat and a finished match starts a fresh round with human identities retained',()=>{
  let clock=0;const r=new Room('A','ice-arena',42,()=>clock),a=peer(),s=r.join(join(),a);r.control(s.token,a,true);assert.equal(r.match.fighters[0].controller,'ai');r.control(s.token,a,false);assert.equal(r.match.fighters[0].controller,'external');
  assert.throws(()=>r.control(s.token,peer(),true),/Join a room first/);r.match.scores[0]=40;r.advance();assert.equal(r.match.phase,'finished');clock=10001;r.advance();assert.equal(r.epoch,2);assert.equal(r.match.phase,'playing');assert.equal(r.match.fighters[0].name,'ALICE');assert.equal(r.match.fighters[0].controller,'external');assert.deepEqual(r.match.scores,[0,0]);
});
test('compact snapshots round-trip public state and never serialize navigation, AI paths or session tokens',()=>{
  const m=createMatch('ice-arena'),p=m.fighters[0];p.pos.x=1.23456;p.hp=71;p.ammo.sniper.clip=2;const wire=encodeFighter(p),copy=m.fighters[1];decodeFighter(wire,copy);assert.equal(copy.pos.x,1.235);assert.equal(copy.hp,71);assert.equal(copy.ammo.sniper.clip,2);
  const r=new Room('A','ice-arena',42),s=r.join(join(),peer()),json=JSON.stringify(r.frame());assert.ok(!json.includes(s.token));for(const key of ['"path"','"nav"','"think"','"queue"'])assert.ok(!json.includes(key));assert.ok(json.length<12000);
});
test('event delivery sends each combat event once per connection and explicit leave releases its seat immediately',()=>{
  const r=new Room('A','ice-arena',42),p=peer(),s=r.join(join(),p);r.input(s.token,p,1,{fire:true});r.advance();r.broadcast();assert.ok(p.messages.at(-1).events.some(e=>e.event.kind==='shot'));r.broadcast();assert.deepEqual(p.messages.at(-1).events,[]);
  r.leave(s.token,p);assert.equal(r.players,0);assert.equal(r.seats.size,0);assert.throws(()=>r.join(join('A','X',s.token),peer()),/expired/);
});
test('real WebSocket clients share authoritative state, cannot move one another, and release stops held input',async t=>{
  const f=await fixture(t),a=await f.client(),b=await f.client();a.send(join('REAL','ALICE'));b.send(join('REAL','BOB'));
  const wa=await a.next(m=>m.type==='welcome'),wb=await b.next(m=>m.type==='welcome');assert.notEqual(wa.playerId,wb.playerId);
  const start=await a.next(m=>m.type==='state'&&m.players===2),own=start.fighters[wa.playerId].p[2],other=start.fighters[wb.playerId].p[2];
  a.send({type:'input',seq:1,playerId:wb.playerId,command:{forward:1,yaw:0}});
  const state=await b.next(m=>m.type==='state'&&m.tick>start.tick&&m.fighters[wa.playerId].p[2]<own-.05);assert.equal(state.fighters[wb.playerId].p[2],other);
  a.send({type:'release'});await wait(80);const z=(await a.next(m=>m.type==='state'&&m.tick>state.tick)).fighters[wa.playerId].p[2];await wait(150);const later=a.messages.findLast(m=>m.type==='state');assert.ok(Math.abs(later.fighters[wa.playerId].p[2]-z)<.11);
  a.send({type:'input',seq:2,command:{hp:999}});assert.equal((await a.next(m=>m.type==='error')).code,'BAD_INPUT');
  const health=await (await fetch(f.address.url+'/healthz')).json();assert.equal(health.players,2);assert.equal(health.tickHz,60);
  const list=await (await fetch(f.address.url+'/rooms')).json();assert.equal(list.rooms[0].players,2);
});
test('reconnect over a new socket reclaims the same player and empty rooms are garbage collected',async t=>{
  const f=await fixture(t,{emptyRoomTtlMs:70}),a=await f.client();a.send(join('RESUME'));const welcome=await a.next(m=>m.type==='welcome');a.ws.close();await once(a.ws,'close');
  const b=await f.client();b.send(join('RESUME','ALICE',welcome.token));const resumed=await b.next(m=>m.type==='welcome');assert.equal(resumed.playerId,welcome.playerId);assert.equal(resumed.token,welcome.token);
  b.ws.close();await once(b.ws,'close');await until(()=>f.server.rooms.size===0,'empty room collection');
});
test('capacity limits, malformed payloads and origin checks bound the public service',async t=>{
  const f=await fixture(t,{maxRooms:1}),a=await f.client();a.send(join('ONE'));await a.next(m=>m.type==='welcome');
  const b=await f.client();b.send(join('TWO'));assert.equal((await b.next(m=>m.type==='error')).code,'SERVER_FULL');
  const c=await f.client();for(let i=0;i<3;i++)c.ws.send('{');const [code]=await once(c.ws,'close');assert.equal(code,1008);
  const allowed=await fixture(t,{origins:['https://allowed.example']}),bad=new WebSocket(allowed.address.url.replace('http:','ws:')+'/ws',{origin:'https://other.example'});bad.on('error',()=>{});await assert.rejects(once(bad,'open'),/403/);
});
test('malformed WebSocket upgrade targets are rejected without stopping the server',async t=>{
  const f=await fixture(t),bad=new WebSocket(f.address.url.replace('http:','ws:')+'//');bad.on('error',()=>{});
  await assert.rejects(once(bad,'open'),/400/);assert.equal((await fetch(f.address.url+'/healthz')).status,200);
  const good=await f.client();good.send(join('AFTER_BAD_URL'));assert.equal((await good.next(m=>m.type==='welcome')).room,'AFTER_BAD_URL');
});

test('server build remains a distinct Node target and records both browser and server cache outputs',()=>{
  const stages=workspaceBuildStages('frontline-fps');assert.equal(stages.length,2);assert.equal(stages[1].config,'games/frontline-fps/server/rollup.config.mjs');assert.deepEqual(stages[1].outputs,['games/frontline-fps/server/dist/server.mjs']);
});
