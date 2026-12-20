import { GameEngine } from '../session/GameEngine';
import { MAPS, type MapId } from './maps/maps';
import { createMatch, tick, STEP, eye, WEAPONS, type Command, type Controller, type WeaponId, type CombatEvent } from './rules/model';
import { ArenaView } from './rendering/ArenaView';
import { FpsHud } from './ui/FpsHud';
import { CombatAudio } from './audio/CombatAudio';
import { SingleSlotGameSave } from '../save/SingleSlotGameSave';
import { MemorySaveBackend } from '@haiyue/engine/save';
import { gamepadFrame, installGamepad } from '../gamepad/runtime';
import { isPreferences, type Preferences } from './rules/preferences';
import { NetworkClient, type ConnectionOptions } from './network/NetworkClient';
import { spawnBug, weakPoint } from './rules/swarm';
import { GRENADE_TYPES, GRENADE_ORDER, type GrenadeKind } from './rules/utilities';
import { capturesGameKey, GAME_KEY_CODES, type GameKeyboard } from './input/keyboard';

const query=new URLSearchParams(location.search),verify=query.has('verify');
const canvas=document.querySelector<HTMLCanvasElement>('#game-canvas')!;
const engine=new GameEngine({canvas,msaaSamples:4,devicePixelRatio:()=>Math.min(devicePixelRatio||1,1.5),clearColor:{r:.52,g:.65,b:.74,a:1}});
const life=new AbortController(),keys=new Set<string>(),external=new Map<number,{command:Command;until:number}>(),errors:string[]=[];
const audio=new CombatAudio();let view:ArenaView|undefined,hud:FpsHud|undefined,disposed=false,viewId=0,tab=false,frames=0;
let match=createMatch(Object.hasOwn(MAPS,query.get('map')??'')?query.get('map') as MapId:'dust-route',Number(query.get('seed')??20261129));
let preferences:Preferences={map:match.map.id,muted:false,ai:false,matches:0,wins:0,kills:0},recorded=false;
const save=new SingleSlotGameSave<Preferences>({gameId:'frontline-fps',name:'前线交锋设置与战绩',validateData:isPreferences,...(verify?{backend:new MemorySaveBackend()}:{})});
let firing=false,aiming=false,grenade=false,reload=false,jump=false,selected:WeaponId|undefined,accumulator=0;
let selectedUtility:GrenadeKind|undefined;
let lookYaw=0,lookPitch=0;
let onlinePaused=false;
const browserKeyboard=(navigator as Navigator&{keyboard?:GameKeyboard}).keyboard;
const keyboard=browserKeyboard&&typeof browserKeyboard.lock==='function'&&typeof browserKeyboard.unlock==='function'?browserKeyboard:undefined;
let keyboardLocked=false,keyboardLease=false,keyboardGeneration=0,ownsFullscreen=false,pointerReleaseExpected=false;
const network=new NetworkClient({
  match(state,id,reset,respawn){match=state;if(reset){audio.reset();viewId=id;view?.setMap(match.map);view?.setFighters(match.fighters);if(state.swarm)void view?.loadSwarm(life.signal).catch(error=>{errors.push(String(error));console.error(error);});if(!network.connected)onlinePaused=true;}if(reset||respawn)syncLook();hud?.showConnection(false);},
  status(status){if(status.active&&!status.connected){clearInput();onlinePaused=true;network.pause(true);hud?.showWeapons(false);unlockPointer();}},
  events(events){dispatchCombat(events);},
});
function dispatchCombat(events:CombatEvent[]):void{const p=match.fighters[viewId]??match.fighters[0]!;for(const event of events){view?.combat(event,match.time);audio.play(event,{id:p.id,pos:eye(p),yaw:p.yaw});}}
const me=()=>match.fighters[network.active?network.playerId:0]!;
function gameplayInput():boolean{return match.phase==='playing'&&(!network.active||!onlinePaused)&&!hud?.weaponsOpen;}
const disposePad=installGamepad('frontline-fps',()=>gameplayInput());
const defaultServer=()=>query.get('server')??`${location.protocol==='https:'?'wss':'ws'}://${['localhost','127.0.0.1'].includes(location.hostname)&&query.get('online')!=='1'?'localhost:8787':location.host}/ws`;
function clearInput():void{keys.clear();firing=false;aiming=false;grenade=false;reload=false;jump=false;selected=undefined;selectedUtility=undefined;tab=false;external.clear();network.release();}
function releaseKeyboard():void{keyboardGeneration++;if(keyboardLease)keyboard?.unlock();keyboardLease=false;keyboardLocked=false;}
async function lockKeyboard():Promise<void>{
  if(!keyboard||!document.fullscreenElement||document.pointerLockElement!==canvas||me().controller!=='human'||match.phase!=='playing'||onlinePaused)return;
  const generation=++keyboardGeneration;keyboardLease=true;
  try{await keyboard.lock(GAME_KEY_CODES);if(generation===keyboardGeneration)keyboardLocked=true;}catch{if(generation===keyboardGeneration){keyboardLocked=false;keyboardLease=false;}}
}
async function fullscreen():Promise<void>{
  if(document.fullscreenElement){releaseKeyboard();await document.exitFullscreen();ownsFullscreen=false;return;}
  try{await document.documentElement.requestFullscreen({navigationUI:'hide'});ownsFullscreen=true;}catch{/* Ordinary game-key cancellation remains active when fullscreen/keyboard lock is unavailable. */}
}
function unlockPointer():void{releaseKeyboard();if(document.pointerLockElement===canvas){pointerReleaseExpected=true;document.exitPointerLock();}}
function captureKey(event:KeyboardEvent):void{if(capturesGameKey(event.code,match.phase==='playing'&&(!network.active||!onlinePaused),document.pointerLockElement===canvas||document.activeElement===canvas,!!hud?.connectionOpen))event.preventDefault();}
function syncLook():void{lookYaw=me().yaw;lookPitch=me().pitch;}
function persist():void{preferences={...preferences,muted:audio.muted,...(!network.active?{map:match.map.id,ai:me().controller==='ai'}:{})};save.save(preferences);}
function toggleSound():void{audio.toggle();persist();}
function toggleAi():void{
  if(network.active){network.control(me().controller==='ai'?'human':'ai');viewId=network.playerId;clearInput();syncLook();if(me().controller==='ai')unlockPointer();return;}
  const p=me();p.controller=p.controller==='ai'?'human':'ai';p.path=[];p.target=-1;p.think=0;delete p.hitBearing;viewId=0;clearInput();syncLook();
  if(p.controller==='ai')unlockPointer();
  persist();
}
function changeMap(id:MapId):void{
  if(network.active)throw Error('联机地图由房间决定');
  if(!Object.hasOwn(MAPS,id))throw Error('Unknown arena map');
  hud?.showWeapons(false);audio.reset();const controller=match.fighters[0]!.controller,phase=match.phase==='playing'?'playing':'menu';
  match=createMatch(id,Number(query.get('seed')??20261129));match.fighters[0]!.controller=controller;match.phase=phase;
  viewId=0;accumulator=0;clearInput();syncLook();view?.setMap(match.map);view?.setFighters(match.fighters);
  if(match.swarm)void view?.loadSwarm(life.signal).catch(error=>{errors.push(String(error));console.error(error);});
  recorded=false;persist();
}
function pause():void{hud?.showWeapons(false);if(network.active){onlinePaused=true;accumulator=0;clearInput();network.pause(true);unlockPointer();audio.pause();return;}if(match.phase==='playing'){match.phase='paused';accumulator=0;clearInput();unlockPointer();audio.pause();}}
function start(requestLock=true):void{
  if(match.swarm&&!view?.swarmReady)return;
  hud?.showWeapons(false);
  if(network.active){if(!network.connected||match.phase==='finished')return;onlinePaused=false;accumulator=0;clearInput();network.pause(false);syncLook();void audio.unlock().catch(console.error);if(requestLock&&me().controller==='human')void canvas.requestPointerLock()?.catch(()=>{});return;}
  if(match.phase==='finished'){changeMap(match.map.id);}
  match.phase='playing';accumulator=0;clearInput();syncLook();void audio.unlock().catch(console.error);
  if(requestLock&&match.fighters[0]!.controller==='human')void canvas.requestPointerLock()?.catch(()=>{/* Click canvas to retry if the host denied pointer lock. */});
}
function menu():void{hud?.showWeapons(false);if(network.active){leaveOnline();return;}match.phase='menu';clearInput();unlockPointer();audio.pause();}
async function connectOnline(options:ConnectionOptions):Promise<void>{pause();await network.connect(options);if(disposed)return;onlinePaused=true;viewId=network.playerId;clearInput();syncLook();hud?.showConnection(false);}
function connectionError(error:unknown):void{if(!disposed&&!(error instanceof DOMException&&error.name==='AbortError'))hud?.showConnection(true);}
function leaveOnline():void{hud?.showWeapons(false);const map=match.map.id;network.disconnect();onlinePaused=false;match=createMatch(map,Number(query.get('seed')??20261129));match.fighters[0]!.controller=preferences.ai?'ai':'human';viewId=0;accumulator=0;clearInput();syncLook();view?.setMap(match.map);view?.setFighters(match.fighters);hud?.showConnection(false);unlockPointer();audio.pause();}
function closeWeapons(lock=true):void{hud?.showWeapons(false);accumulator=0;clearInput();if(lock&&gameplayInput()&&me().controller==='human')void canvas.requestPointerLock()?.catch(()=>{});}
function toggleWeapons():void{if(hud?.weaponsOpen){closeWeapons();return;}if(!gameplayInput()||me().controller!=='human'||!me().alive)return;hud?.showWeapons(true);accumulator=0;clearInput();unlockPointer();}
function chooseWeapon(id:WeaponId):void{if(!Object.hasOwn(WEAPONS,id)||match.phase!=='playing'||onlinePaused||!me().alive)return;closeWeapons();selected=id;}
function chooseGrenade(kind:GrenadeKind):void{if(!Object.hasOwn(GRENADE_TYPES,kind)||match.phase!=='playing'||onlinePaused||!me().alive)return;closeWeapons();selectedUtility=kind;}
function openNetwork():void{pause();hud?.showConnection(true);}
function closeNetwork():void{if(network.active)leaveOnline();else hud?.showConnection(false);}
function control(id:number,controller:Controller):void{
  if(network.active){if(id!==network.playerId)throw Error('只能控制自己的联机角色');network.control(controller);viewId=id;clearInput();syncLook();if(controller!=='human')unlockPointer();return;}
  const p=match.fighters[id];if(!p||!['human','ai','external'].includes(controller)||(controller==='human'&&id!==0))throw Error('Invalid controller or fighter');
  p.controller=controller;p.path=[];p.target=-1;p.think=0;delete p.hitBearing;external.delete(id);if(id===0){viewId=0;clearInput();syncLook();if(controller!=='human')unlockPointer();}
}
/** External AI/agent bridge, same command contract as local input and built-in bots. */
function command(id:number,value:Command):void{
  if(network.active&&id!==network.playerId)throw Error('只能控制自己的联机角色');
  const p=match.fighters[id];if(!p||p.controller!=='external')throw Error('Set fighter controller to external first');
  const safe:Command={};
  for(const k of ['forward','strafe','yaw','pitch'] as const)if(typeof value[k]==='number'&&Number.isFinite(value[k]))safe[k]=value[k];
  for(const k of ['fire','reload','grenade','jump','crouch','sprint','aim'] as const)if(typeof value[k]==='boolean')safe[k]=value[k];
  if(value.weapon&&Object.hasOwn(WEAPONS,value.weapon))safe.weapon=value.weapon;
  if(value.grenadeKind&&Object.hasOwn(GRENADE_TYPES,value.grenadeKind))safe.grenadeKind=value.grenadeKind;
  external.set(id,{command:safe,until:match.time+.25});
}
function snapshot(){return {
  schemaVersion:1,mode:match.mode,swarm:match.swarm?structuredClone({...match.swarm,paths:undefined}):null,ready:!disposed&&!!hud,frames,map:match.map.id,phase:match.phase,time:match.time,remaining:match.remaining,scores:[...match.scores],winner:match.winner,viewId,
  fighters:structuredClone(match.fighters),grenades:structuredClone(match.grenades),smokes:structuredClone(match.smokes),events:structuredClone(match.events),traces:structuredClone(match.traces),
  rendering:{loadedModels:disposed?0:view?.loadedModels??0,nativeGui:!disposed&&!!hud,instances:disposed?undefined:view?.modelInstances,combat:disposed?undefined:view?.combatVisuals},audio:audio.snapshot(),input:{pointerLocked:document.pointerLockElement===canvas,fullscreen:!!document.fullscreenElement,keyboardSupported:!!keyboard,keyboardLocked,weaponsOpen:!!hud?.weaponsOpen},muted:audio.muted,errors:[...errors],network:network.snapshot(),localPlayerId:network.active?network.playerId:0,clientPaused:onlinePaused,
};}
function dispose():void{
  if(disposed)return;disposed=true;clearInput();network.disconnect(false);life.abort();unlockPointer();disposePad();audio.dispose();view?.dispose();engine.destroy();void save.flush();
  if(ownsFullscreen&&document.fullscreenElement)void document.exitFullscreen().catch(()=>{});
  if((window as Window&{frontline?:unknown}).frontline===api)delete (window as Window&{frontline?:unknown}).frontline;
}
const api={snapshot,command,control,start:()=>start(false),pause,menu,map:changeMap,dispose,
  connect:connectOnline,disconnect:leaveOnline,network:()=>network.snapshot(),
  observe:(id:number)=>{if(!match.fighters[id])throw Error('Invalid fighter');viewId=id;},
  hud:()=>hud?.snapshot(),
  // A deterministic replay hook is deliberately limited to verification sessions.
  ...(verify?{
    freeze:()=>{engine.stop();return snapshot();},unfreeze:()=>engine.run(),
    fixture:(kind:'target'|'wall'|'incoming'|'grenade'|'hud'|'stairs'|'boxes'|'flash'|'smoke'|'smoke-inside'|'roster')=>{
      if(network.active)throw Error('Verification fixture is offline only');hud?.showWeapons(false);audio.reset();match=createMatch(kind==='stairs'||kind==='boxes'?'dust-route':'ice-arena',42);match.phase='playing';
      for(const p of match.fighters){p.controller='external';p.protection=100;}
      const p=match.fighters[0]!;p.controller='human';p.pos={x:kind==='wall'?-7:0,y:0,z:kind==='wall'?13:kind==='grenade'?12:10};p.yaw=0;p.pitch=kind==='wall'?0:kind==='grenade'?-.17:-.065;
      const enemy=match.fighters[5]!;enemy.pos={x:0,y:0,z:4};enemy.protection=0;enemy.armor=0;
      if(kind==='stairs'){p.pos={x:29.5,y:0,z:-2.8};p.pitch=.035;enemy.pos={x:31,y:1.8,z:-14};}
      if(kind==='boxes'){p.pos={x:3.1,y:0,z:26};p.pitch=-.04;}
      if(kind==='incoming'){p.protection=0;p.armor=0;enemy.yaw=Math.PI;enemy.pitch=-.065;}
      if(kind==='grenade'){p.grenades=1;match.grenades.push({id:++match.serial,owner:0,pos:{x:0,y:.11,z:6},vel:{x:0,y:0,z:0},fuse:.3});}
      if(kind==='flash'||kind==='smoke'||kind==='smoke-inside'){p.pos={x:0,y:0,z:kind==='smoke-inside'?6:12};p.yaw=0;p.pitch=0;enemy.pos={x:0,y:0,z:0};match.grenades.push({id:++match.serial,owner:0,kind:kind==='flash'?'flash':'smoke',pos:{x:0,y:kind==='flash'?1.57:.1,z:6},vel:{x:0,y:0,z:0},fuse:.3});}
      if(kind==='hud'){
        p.name='当前玩家';match.fighters[1]!.name='友军名称一二三四五六七八九十';match.fighters[5]!.name='敌方玩家';
        for(const f of match.fighters){f.kills=f.id*11;f.deaths=f.id*3;}
        match.feed=[{actor:0,victim:5,weapon:'sniper',headshot:true},{actor:6,victim:2,weapon:'rifle',headshot:false},{actor:1,victim:7,weapon:'pistol',headshot:false}].map(f=>({...f,weapon:f.weapon as WeaponId,team:match.fighters[f.actor]!.team,time:0,text:`${match.fighters[f.actor]!.name} > ${match.fighters[f.victim]!.name}`}));
      }
      if(kind==='roster'){match.map={...match.map,blocks:[]};for(const f of match.fighters){f.controller='external';f.pos={x:(f.id-4)*1.8,y:0,z:0};f.yaw=Math.PI;f.pitch=0;}const observer=match.fighters[9]!;observer.pos={x:0,y:0,z:10.5};observer.yaw=0;observer.pitch=-.03;}
      viewId=kind==='roster'?9:0;accumulator=0;clearInput();syncLook();view?.setMap(match.map);view?.setFighters(match.fighters);return snapshot();
    },
    swarmFixture:async(kind:'overview'|'weak'|'armor'|'horde'|'victory'|'defeat')=>{
      if(network.active)throw Error('Verification fixture is offline only');await view!.loadSwarm(life.signal);audio.reset();hud?.showWeapons(false);match=createMatch('swarm-outpost',42);match.phase='playing';
      for(const p of match.fighters){p.controller='external';p.protection=100;p.pos={x:(p.id%5-2)*6,y:0,z:24+Math.floor(p.id/5)*3};}const p=match.fighters[0]!;p.controller='human';p.pos={x:0,y:0,z:11};p.yaw=0;p.pitch=0;
      const s=match.swarm!;s.nextSpawn=100;s.nextElite=100;
      if(kind==='weak'||kind==='armor'){const e=spawnBug(match,'elite',0)!;e.pos={x:0,y:0,z:0};e.yaw=Math.PI;e.age=2;p.weapon='sniper';const point=kind==='weak'?weakPoint(e).pos:{x:0,y:.5,z:0};p.pitch=Math.atan2(point.y-eye(p).y,Math.hypot(point.x-p.pos.x,point.z-p.pos.z));}
      if(kind==='overview'||kind==='horde'){const count=kind==='horde'?30:7;match.time=kind==='horde'?240:90;match.remaining=300-match.time;s.wave=kind==='horde'?9:4;for(let i=0;i<count;i++){const e=spawnBug(match,i%9===0?'elite':i%4===0?'runner':'crawler',i%6)!;e.pos={x:(i%7-3)*3.2,y:0,z:-2-Math.floor(i/7)*5};e.yaw=Math.PI;e.age=3;}p.pos={x:0,y:0,z:12};p.pitch=-.035;}
      if(kind==='victory'){match.time=300-STEP;match.remaining=STEP;}if(kind==='defeat')s.core.hp=0;
      viewId=0;accumulator=0;clearInput();syncLook();view!.setMap(match.map);view!.setFighters(match.fighters);view!.sync(match,0);return snapshot();
    },
    step:(count:number)=>{
      if(network.active)throw Error('联机模拟由服务器推进');
      const before=match.time;
      for(let i=0;i<Math.max(0,Math.min(18000,Math.floor(count)));i++){tick(match);dispatchCombat(match.events);}
      view?.sync(match,viewId,match.time-before);return snapshot();
    },
  }:{}),
};
async function boot():Promise<void>{
  const [,saved]=await Promise.all([engine.init(),save.load().catch(()=>null)]);if(disposed){engine.destroy();return;}
  if(saved){preferences=saved;if(!query.has('map'))match=createMatch(saved.map,Number(query.get('seed')??20261129));audio.muted=saved.muted;if(!query.has('ai')&&saved.ai)match.fighters[0]!.controller='ai';}
  engine.device.addEventListener('uncapturederror',event=>{errors.push(event.error.message);console.error(event.error);},{signal:life.signal});
  view=new ArenaView(engine);await Promise.all([view.load(life.signal),audio.load(life.signal)]);if(disposed)return;
  view.scene.world.addRuntimeIntegration({onDetach:()=>{releaseKeyboard();if(ownsFullscreen&&document.fullscreenElement===document.documentElement){ownsFullscreen=false;void document.exitFullscreen().catch(()=>{});}}});
  if(match.swarm)await view.loadSwarm(life.signal);view.setMap(match.map);view.setFighters(match.fighters);
  hud=new FpsHud(view,{start,ai:toggleAi,map:changeMap,sound:()=>{toggleSound();void audio.unlock().catch(console.error);},menu,network:openNetwork,closeNetwork,weapon:chooseWeapon,grenade:chooseGrenade,weapons:toggleWeapons,
    defaults:{url:defaultServer(),room:query.get('room')??'PUBLIC',name:query.get('name')??'PLAYER'},
    fullscreen:()=>{void fullscreen();},connect:(url,room,name)=>{void connectOnline({url,room,name,map:match.map.id}).catch(connectionError);}});
  await hud.load(life.signal);if(disposed)return;
  canvas.tabIndex=0;engine.resizeToDisplaySize();
  const resize=new ResizeObserver(()=>engine.resizeToDisplaySize());resize.observe(canvas);life.signal.addEventListener('abort',()=>resize.disconnect(),{once:true});
  const options={signal:life.signal};
  // Mouse events report each button transition, including left click while right click is held.
  canvas.addEventListener('mousedown',event=>{
    if(hud!.hit(event.clientX,event.clientY))return;
    if(!gameplayInput()||me().controller!=='human')return;
    canvas.focus();if(document.pointerLockElement!==canvas){void audio.unlock().catch(console.error);void canvas.requestPointerLock()?.catch(()=>{});return;}
    if(event.button===0)firing=true;if(event.button===2)aiming=true;
  },options);
  window.addEventListener('mouseup',event=>{if(event.button===0)firing=false;if(event.button===2)aiming=false;},options);
  canvas.addEventListener('contextmenu',event=>event.preventDefault(),options);
  document.addEventListener('mousemove',event=>{if(document.pointerLockElement!==canvas||!gameplayInput()||me().controller!=='human')return;
    lookYaw-=event.movementX*.002;lookPitch=Math.max(-1.4,Math.min(1.4,lookPitch-event.movementY*.002));
  },options);
  canvas.addEventListener('wheel',event=>{if(!gameplayInput()||document.pointerLockElement!==canvas)return;event.preventDefault();const weapons:WeaponId[]=['rifle','pistol','sniper'];selected=weapons[(weapons.indexOf(me().weapon)+(event.deltaY>0?1:2))%3];},{signal:life.signal,passive:false});
  document.addEventListener('keydown',event=>{
    if(hud?.connectionOpen){if(event.code==='Escape')closeNetwork();return;}
    captureKey(event);
    if(event.repeat)return;
    if(event.code==='Escape'){if(hud?.weaponsOpen)closeWeapons(false);else pause();return;}
    if(event.code==='KeyM'){toggleSound();return;}
    if(event.code==='KeyF'){void fullscreen();return;}
    if(event.code==='Enter'&&(match.phase!=='playing'||(network.active&&onlinePaused))){start();return;}
    if(event.code==='KeyB'){toggleWeapons();return;}
    if(hud?.weaponsOpen){const id=event.code==='Digit1'?'rifle':event.code==='Digit2'?'pistol':event.code==='Digit3'?'sniper':undefined;if(id)chooseWeapon(id);const utility=GRENADE_ORDER[Number(event.code.replace('Digit',''))-4];if(utility)chooseGrenade(utility);return;}
    if(!gameplayInput())return;
    keys.add(event.code);if(event.code==='Tab')tab=true;
    if(event.code==='KeyP'){toggleAi();return;}
    if(event.code==='KeyV'&&me().controller==='ai'){viewId=(viewId+1)%match.fighters.length;return;}
    if(event.code==='KeyR')reload=true;if(event.code==='KeyG')grenade=true;if(event.code==='Space')jump=true;
    if(event.code==='Digit1')selected='rifle';if(event.code==='Digit2')selected='pistol';if(event.code==='Digit3')selected='sniper';const utility=GRENADE_ORDER[Number(event.code.replace('Digit',''))-4];if(utility)selectedUtility=utility;
  },options);
  document.addEventListener('keyup',event=>{captureKey(event);keys.delete(event.code);if(event.code==='Tab')tab=false;},options);
  document.addEventListener('pointerlockchange',()=>{const expected=pointerReleaseExpected;pointerReleaseExpected=false;if(document.pointerLockElement===canvas)void lockKeyboard();else{releaseKeyboard();if(!expected&&!hud?.weaponsOpen&&me().controller==='human'&&match.phase==='playing')pause();}},options);
  document.addEventListener('fullscreenchange',()=>{if(document.fullscreenElement)void lockKeyboard();else{ownsFullscreen=false;releaseKeyboard();}},options);
  window.addEventListener('blur',()=>{releaseKeyboard();clearInput();if(me().controller==='human')pause();},options);
  document.addEventListener('visibilitychange',()=>{if(document.hidden){pause();engine.stop();}else engine.run();},options);
  window.addEventListener('pagehide',event=>{if(!event.persisted)dispose();else{pause();engine.stop();}},options);
  window.addEventListener('pageshow',()=>{if(!disposed)engine.run();},options);
  engine.on('update',event=>{
    const dt=Math.min(.1,Math.max(0,event.detail.delta/1000));accumulator+=match.phase==='playing'&&(!network.active||!onlinePaused)?dt:0;
    const pad=gamepadFrame();
    if(hud!.weaponsOpen&&!me().alive)closeWeapons(false);
    if(gameplayInput()&&pad?.pressed.has('b9'))pause();
    if(gameplayInput()&&me().controller==='human'&&pad){
      if(pad.pressed.has('b2'))reload=true;if(pad.pressed.has('b4'))grenade=true;if(pad.pressed.has('b0'))jump=true;
      if(pad.pressed.has('b14')||pad.pressed.has('b15'))selectedUtility=GRENADE_ORDER[(GRENADE_ORDER.indexOf(me().utility)+(pad.pressed.has('b15')?1:2))%3];
      if(pad.pressed.has('b3')){const ids:WeaponId[]=['rifle','pistol','sniper'];selected=ids[(ids.indexOf(me().weapon)+1)%3];}
    }
    while(accumulator>=STEP){
      const inputs=new Map<number,Command>();
      if(['menu','paused','finished'].includes(match.phase)){accumulator=0;break;}
      if(me().controller==='human'&&gameplayInput()){
        lookYaw-=(pad?.values.rx??0)*STEP*2.5;lookPitch=Math.max(-1.4,Math.min(1.4,lookPitch-(pad?.values.ry??0)*STEP*2.1));
        inputs.set(network.active?network.playerId:0,{forward:Number(keys.has('KeyW')||keys.has('ArrowUp'))-Number(keys.has('KeyS')||keys.has('ArrowDown'))-(pad?.values.y??0),strafe:Number(keys.has('KeyD')||keys.has('ArrowRight'))-Number(keys.has('KeyA')||keys.has('ArrowLeft'))+(pad?.values.x??0),yaw:lookYaw,pitch:lookPitch,fire:firing||!!pad?.held.has('b7'),reload,grenade,...(selectedUtility||grenade?{grenadeKind:selectedUtility??me().utility}:{}),jump,aim:aiming||!!pad?.held.has('b6'),crouch:keys.has('ControlLeft')||keys.has('ControlRight')||keys.has('KeyC')||!!pad?.held.has('b1'),sprint:keys.has('ShiftLeft')||keys.has('ShiftRight')||!!pad?.held.has('b10'),...(selected?{weapon:selected}:{})});
      }
      for(const [id,entry] of external)if(entry.until>match.time)inputs.set(id,entry.command);else external.delete(id);
      if(network.active){if(network.connected&&!onlinePaused&&me().controller!=='ai')network.submit(inputs.get(network.playerId)??{});grenade=false;reload=false;jump=false;selected=undefined;selectedUtility=undefined;accumulator-=STEP;continue;}
      const wasAlive=match.fighters[0]!.alive;
      tick(match,inputs);dispatchCombat(match.events);
      if(!wasAlive&&match.fighters[0]!.alive)syncLook();
      if(match.fighters[0]!.controller==='human'&&!match.fighters[0]!.alive)syncLook();
      grenade=false;reload=false;jump=false;selected=undefined;selectedUtility=undefined;accumulator-=STEP;
      if(match.phase==='finished'){
        if(!recorded){recorded=true;preferences.matches++;preferences.kills+=match.fighters[0]!.kills;if(match.winner===0)preferences.wins++;persist();}
        unlockPointer();clearInput();accumulator=0;break;
      }
    }
    if(network.active)network.update();
    view!.sync(match,viewId,match.phase==='playing'&&!onlinePaused?dt:0);hud!.sync(match,viewId,document.pointerLockElement===canvas||!!pad,tab,audio.muted,network.snapshot(),onlinePaused);frames++;
  });
  Object.assign(window,{frontline:api});syncLook();
  if(query.get('ai')==='1'){match.fighters[0]!.controller='ai';start(false);}
  document.getElementById('status')!.hidden=true;document.body.dataset.renderStatus='ready';
  engine.run();
  if(query.get('online')==='1')void connectOnline({url:defaultServer(),room:query.get('room')??'PUBLIC',name:query.get('name')??'PLAYER',map:match.map.id}).catch(connectionError);
}
void boot().catch(error=>{errors.push(String(error));console.error(error);dispose();document.body.dataset.renderStatus='failed';const status=document.getElementById('status')!;status.hidden=false;status.textContent=`启动失败：${String(error)}`;const result=document.getElementById('result')!;result.dataset.status='failed';result.textContent=JSON.stringify({status:'failed',errors});});
