import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdirSync,readFileSync,readdirSync,writeFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {execFileSync} from 'node:child_process';
import {createGameServer} from '../games/frontline-fps/server/dist/server.mjs';
import {runChromeWebGpuFixture} from '../../Engine/scripts/webgpu-gate/chrome-runner.mjs';

const root=resolve(import.meta.dirname,'..'),output=resolve(root,'artifacts/frontline-network');mkdirSync(output,{recursive:true});
const server=createGameServer({port:0,host:'127.0.0.1',emptyRoomTtlMs:200,publicRoot:resolve(root,'games/frontline-fps/server/dist/public')});
const address=await server.listen(),url=address.url.replace('http:','ws:')+'/ws',participants=[],checks=[],states={};
let release,reject,coordination;const gate=new Promise((yes,no)=>{release=yes;reject=no;});gate.catch(()=>{});
const delay=ms=>new Promise(done=>setTimeout(done,ms));
const files=['scripts/verify-frontline-network.mjs','scripts/workspace-build.mjs','scripts/package-frontline-server.mjs','games/manifest.json','games/shared/ui/GameHud.ts','games/frontline-fps/bundle.js','games/frontline-fps/server/rollup.config.mjs','games/frontline-fps/server/dist/server.mjs','render.yaml',...readdirSync(resolve(root,'games/frontline-fps'),{recursive:true}).filter(f=>/\.(ts|html|json|glb|png|wav)$/.test(f)&&!f.startsWith('server/dist/')&&!f.startsWith('server\\dist\\')).map(f=>'games/frontline-fps/'+f.replaceAll('\\','/'))];
const fingerprints=Object.fromEntries(files.map(f=>[f,createHash('sha256').update(readFileSync(resolve(root,f))).digest('hex')]));
async function coordinate(){
  const [a,b]=participants.sort((x,y)=>x.name.localeCompare(y.name));const sa=await a.evaluate('frontline.snapshot()'),sb=await b.evaluate('frontline.snapshot()');
  const aid=sa.localPlayerId,bid=sb.localPlayerId;
  const check=(value,label)=>{assert.ok(value,label);checks.push(label);};
  check(aid!==bid,'two independent browsers receive different server-assigned seats');check(sa.map==='ice-arena'&&sb.map==='ice-arena','both browsers use the server-selected map');
  const room=server.rooms.get('BROWSER');assert.ok(room);
  // Diagnostic fixture protects participants while synchronization is exercised; built-in AI remains active.
  room.match.fighters[aid].protection=30;room.match.fighters[bid].protection=30;
  check(room.match.fighters.filter(p=>p.controller==='ai').length===8,'eight bots run on the authoritative server');
  await Promise.all([a.evaluate('frontline.start();true'),b.evaluate('frontline.start();true')]);
  const initial=await a.evaluate(`frontline.snapshot().fighters[${aid}].pos.z`);
  await a.key('KeyW','w',true);await delay(220);await a.key('KeyW','w',false);
  await b.until(`frontline.snapshot().fighters[${aid}].pos.z<${initial}-.2`,'remote movement');check(true,'one browser sees the other player move');
  await a.key('Digit2','2',true);await a.key('Digit2','2',false);await b.until(`frontline.snapshot().fighters[${aid}].weapon==='pistol'&&frontline.snapshot().fighters[${aid}].switching===0`,'remote weapon switch and draw complete');check(true,'weapon switching is authoritative and visible remotely');
  await a.evaluate(`frontline.control(${aid},'external');frontline.command(${aid},{fire:true});true`);
  await b.until(`frontline.snapshot().fighters[${aid}].ammo.pistol.clip<12`,'remote firing');check(true,'firing reduces the same magazine on both browsers');
  await a.evaluate(`frontline.command(${aid},{reload:true});true`);await b.until(`frontline.snapshot().fighters[${aid}].reload>0`,'remote reload begins');await b.until(`frontline.snapshot().fighters[${aid}].ammo.pistol.clip===12&&frontline.snapshot().fighters[${aid}].reload===0`,'remote reload complete');check(true,'reload and reserve ammunition synchronize');
  await a.evaluate(`frontline.command(${aid},{grenade:true});true`);await b.until(`frontline.snapshot().fighters[${aid}].grenades===1&&frontline.snapshot().grenades.some(g=>g.owner===${aid})`,'remote grenade');check(true,'grenade inventory and projectile synchronize');
  const clock=await b.evaluate('frontline.snapshot().time');await a.evaluate('frontline.pause();true');await delay(200);
  check(await b.evaluate(`frontline.snapshot().phase==='playing'&&frontline.snapshot().time>${clock}+.1`),'one player pausing never pauses the shared room');
  await a.evaluate(`frontline.control(${aid},'ai');true`);await b.until(`frontline.snapshot().fighters[${aid}].controller==='ai'`,'server AI handoff');check(true,'AI takeover is visible to the other player');
  const held=await a.evaluate(`frontline.snapshot().fighters[${aid}]`),runningTime=await b.evaluate('frontline.snapshot().time');await delay(250);const heldAfter=await a.evaluate(`frontline.snapshot().fighters[${aid}]`);check(Math.hypot(heldAfter.pos.x-held.pos.x,heldAfter.pos.z-held.pos.z)<.001&&heldAfter.ammo.rifle.clip===held.ammo.rifle.clip&&await b.evaluate(`frontline.snapshot().time>${runningTime}`),'multiplayer pause holds an AI-controlled local character while the rest of the room continues');
  assert.equal(server.rooms.get('BROWSER'),room,'the shared room remains alive during the connection tests');const seat=[...room.seats.values()].find(s=>s.id===aid);assert.ok(seat?.peer,'the participant retains its connected server seat');seat.peer.close(4000,'diagnostic connection interruption');
  await a.until('frontline.network().state===\'reconnecting\'','automatic reconnect begins');await a.until('frontline.network().connected','automatic reconnect completes');
  check(await a.evaluate(`frontline.snapshot().localPlayerId===${aid}`),'reconnect retains the same server-assigned player');
  await a.evaluate(`frontline.control(${aid},'human');frontline.start();true`);await delay(120);
  for(const p of [a,b]){states[p.name]=await p.evaluate('frontline.snapshot()');check(states[p.name].errors.length===0,`${p.name}: no WebGPU validation errors`);const shot=await p.cdp.call('Page.captureScreenshot',{format:'png'});writeFileSync(resolve(output,`${p.name}.png`),Buffer.from(shot.result.data,'base64'));}
  const health=await (await fetch(address.url+'/healthz')).json();check(health.players===2,'health endpoint reports both browser sessions');
  const response=await fetch(address.url+'/games/frontline-fps/assets/models/rifle.glb');check(response.ok&&Buffer.from(await response.arrayBuffer()).equals(readFileSync(resolve(root,'games/frontline-fps/assets/models/rifle.glb'))),'production static hosting serves the actual model bytes');
  const clientResponse=await fetch(address.url+'/games/frontline-fps/bundle.js');check(clientResponse.ok&&Buffer.from(await clientResponse.arrayBuffer()).equals(readFileSync(resolve(root,'games/frontline-fps/bundle.js'))),'packaged browser client matches the verified game build');
  check((await fetch(address.url+'/')).url.includes('/games/frontline-fps/index.html?online=1'),'production root opens online mode');
  // Real server damage and surface contacts; keep other bots navigating without firing during this fixture.
  for(const p of room.match.fighters)if(p.controller==='ai'){p.target=-1;p.think=10;p.reaction=10;}
  const shooter=room.match.fighters[aid],victim=room.match.fighters[bid];shooter.pos={x:0,y:0,z:10};shooter.yaw=0;shooter.pitch=-.065;shooter.cooldown=0;shooter.weapon='rifle';shooter.ammo.rifle.clip=30;victim.pos={x:0,y:0,z:4};victim.hp=1;victim.armor=0;victim.protection=0;room.broadcast();
  await a.evaluate(`frontline.control(${aid},'external');frontline.start();frontline.command(${aid},{fire:true,yaw:0,pitch:-.065});true`);
  await a.until(`!frontline.snapshot().fighters[${bid}].alive&&frontline.snapshot().rendering.combat.bloodParticles>0&&frontline.snapshot().rendering.combat.corpses.length>0`,'server kill and remote falling body');
  await b.until('frontline.snapshot().rendering.combat.bloodParticles>0','remote blood particles');check(true,'authoritative enemy hits emit blood on both network clients');
  await b.until('frontline.snapshot().audio.played.hurt>0','victim damage audio');check(true,'authoritative player damage plays the victim feedback on the correct network client');
  await a.until('frontline.snapshot().rendering.combat.corpses.some(c=>c.rotation[0]>.4)','remote death animation progresses');check(true,'network death retains an animated corpse on the observing client');
  const corpse=await a.cdp.call('Page.captureScreenshot',{format:'png'});writeFileSync(resolve(output,'ALICE-corpse.png'),Buffer.from(corpse.result.data,'base64'));
  shooter.pos={x:-7,y:0,z:13};shooter.cooldown=0;shooter.yaw=0;shooter.pitch=0;room.broadcast();await a.evaluate(`frontline.command(${aid},{fire:true,yaw:0,pitch:0});true`);
  await Promise.all([a.until('frontline.snapshot().rendering.combat.bulletMarks.length>0&&frontline.snapshot().rendering.combat.sparkParticles>0&&frontline.snapshot().rendering.combat.smokeParticles>0','local network wall contact'),b.until('frontline.snapshot().rendering.combat.bulletMarks.length>0&&frontline.snapshot().rendering.combat.sparkParticles>0&&frontline.snapshot().rendering.combat.smokeParticles>0','remote network wall contact')]);check(true,'server wall impacts create scars, sparks and smoke on both network clients');
  states.combat={ALICE:(await a.evaluate('frontline.snapshot()')).rendering.combat,BOB:(await b.evaluate('frontline.snapshot()')).rendering.combat};
  await a.until(`frontline.snapshot().fighters[${bid}].alive`,'network respawn');check(await a.evaluate('frontline.snapshot().rendering.combat.corpses.length===0'),'network respawn removes the corpse and restores standing actors');
  const explosionBefore=await Promise.all([a.evaluate('frontline.snapshot().audio.played.explosion??0'),b.evaluate('frontline.snapshot().audio.played.explosion??0')]);room.match.grenades.push({id:++room.match.serial,owner:aid,pos:{x:-7,y:.11,z:11},vel:{x:0,y:0,z:0},fuse:.15});
  await Promise.all([a.until(`frontline.snapshot().audio.played.explosion>${explosionBefore[0]}&&frontline.snapshot().rendering.combat.explosions.smokeParticles>0`,'local network explosion'),b.until(`frontline.snapshot().audio.played.explosion>${explosionBefore[1]}&&frontline.snapshot().rendering.combat.explosions.smokeParticles>0`,'remote network explosion')]);check(true,'a real server grenade synchronizes explosion sound and layered particles on both clients');
  for(const p of [a,b]){const sound=await p.evaluate('frontline.snapshot().audio');check(sound.buffers===7&&sound.error===null&&sound.voices<=32,`${p.name}: Engine audio buffers and voice ownership remain bounded`);}
  const soundResponse=await fetch(address.url+'/games/frontline-fps/assets/audio/explosion.wav');check(soundResponse.headers.get('content-type')==='audio/wav'&&Buffer.from(await soundResponse.arrayBuffer()).equals(readFileSync(resolve(root,'games/frontline-fps/assets/audio/explosion.wav'))),'production server serves the original explosion PCM with audio/wav MIME');
  check((await a.evaluate('frontline.snapshot().errors.length'))===0&&(await b.evaluate('frontline.snapshot().errors.length'))===0,'network combat effects produce no WebGPU validation errors');
  await Promise.all(participants.map(p=>p.evaluate('frontline.dispose();true')));for(let i=0;i<100&&server.rooms.size;i++)await delay(10);
  check(server.rooms.size===0,'both browsers dispose sockets and empty rooms are collected');
}
try{
  const solo=await runChromeWebGpuFixture({root,fixture:'games/frontline-fps/index.html',query:{verify:1,online:1,server:url,room:'SOLO',name:'SOLO',map:'dust-route'},timeoutMs:120000,disableDx12InfoCollection:true,visualCapture:{viewportWidth:1280,viewportHeight:800},failureCaptureExpression:'window.frontline?.snapshot()',interact:async cdp=>{
    const evaluate=async expression=>{const r=await cdp.call('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true});if(r.result?.exceptionDetails)throw Error(r.result.exceptionDetails.exception?.description??r.result.exceptionDetails.text);return r.result?.result?.value;};
    const until=async(expression,label)=>{for(let i=0;i<300;i++){if(await evaluate(expression))return;await delay(50);}throw Error(`Timed out SOLO: ${label}`);};
    await until('window.frontline?.network().connected&&frontline.network().roomPaused','initial solo room pause');checks.push('a solo online room waits in a frozen state until its player starts');await evaluate('frontline.start();true');await until('!frontline.network().roomPaused&&frontline.snapshot().time>.2','solo room starts');
    const id=await evaluate('frontline.snapshot().localPlayerId'),soloRoom=server.rooms.get('SOLO'),fighter=soloRoom.match.fighters[id];fighter.pos={x:29.5,y:0,z:-2.8};fighter.yaw=0;fighter.pitch=0;fighter.vy=0;fighter.protection=30;soloRoom.broadcast();
    await until(`Math.abs(frontline.snapshot().fighters[${id}].pos.x-29.5)<.01`,'Dust stair spawn synchronization');
    await cdp.call('Input.dispatchKeyEvent',{type:'keyDown',code:'KeyW',key:'w',windowsVirtualKeyCode:87});await until(`frontline.snapshot().fighters[${id}].pos.y>1.79&&frontline.snapshot().fighters[${id}].pos.z<-10.6`,'online Dust stair ascent');await cdp.call('Input.dispatchKeyEvent',{type:'keyUp',code:'KeyW',key:'w',windowsVirtualKeyCode:87});await delay(150);assert.equal(fighter.pos.y,1.8);assert.ok(Math.abs((await evaluate(`frontline.snapshot().fighters[${id}].pos.y`))-fighter.pos.y)<.01);checks.push('native online walking reaches the Dust terrace with client prediction and authoritative server height in agreement');
    await cdp.call('Input.dispatchKeyEvent',{type:'keyDown',code:'Space',key:' ',windowsVirtualKeyCode:32});await until(`frontline.snapshot().fighters[${id}].pos.y>2.25`,'online elevated jump');await cdp.call('Input.dispatchKeyEvent',{type:'keyUp',code:'Space',key:' ',windowsVirtualKeyCode:32});await until(`Math.abs(frontline.snapshot().fighters[${id}].pos.y-1.8)<.001&&frontline.snapshot().fighters[${id}].vy===0`,'online terrace landing');assert.equal(fighter.pos.y,1.8);checks.push('an online player can jump from the high terrace and land on its authoritative support');
    const terrainShot=await cdp.call('Page.captureScreenshot',{format:'png'});writeFileSync(resolve(output,'SOLO-dust-terrace.png'),Buffer.from(terrainShot.result.data,'base64'));await evaluate(`frontline.control(${id},'ai');true`);await until(`frontline.snapshot().fighters[${id}].controller==='ai'`,'solo AI control');await evaluate('frontline.pause();true');await until('frontline.network().roomPaused','server pauses the entire solo room');await delay(130);
    states.SOLO=await evaluate('frontline.snapshot()');assert.equal(states.SOLO.network.players,1);assert.deepEqual(states.SOLO.errors,[]);const before=await evaluate('JSON.stringify({time:frontline.snapshot().time,remaining:frontline.snapshot().remaining,fighters:frontline.snapshot().fighters,grenades:frontline.snapshot().grenades})');await cdp.call('Input.dispatchKeyEvent',{type:'keyDown',code:'KeyW',key:'w',windowsVirtualKeyCode:87});await delay(300);await cdp.call('Input.dispatchKeyEvent',{type:'keyUp',code:'KeyW',key:'w',windowsVirtualKeyCode:87});const after=await evaluate('JSON.stringify({time:frontline.snapshot().time,remaining:frontline.snapshot().remaining,fighters:frontline.snapshot().fighters,grenades:frontline.snapshot().grenades})');assert.equal(after,before);checks.push('solo online pause freezes the player, all bots, projectiles and the match clock even in AI-control mode');
    const shot=await cdp.call('Page.captureScreenshot',{format:'png'});writeFileSync(resolve(output,'SOLO-paused.png'),Buffer.from(shot.result.data,'base64'));await evaluate('frontline.start();true');await until(`!frontline.network().roomPaused&&frontline.snapshot().time>${states.SOLO.time}+.1`,'solo room resumes');assert.ok(await evaluate(`frontline.snapshot().fighters[${id}].controller==='ai'`));checks.push('resuming the solo room restores simulation and the selected AI mode');await evaluate('frontline.dispose();true');
    await evaluate(`document.querySelector('#result').dataset.status='passed';document.querySelector('#result').textContent=JSON.stringify({status:'passed'});true`);
  }});
  const captureResults=await Promise.allSettled(['ALICE','BOB'].map(name=>runChromeWebGpuFixture({root,fixture:'games/frontline-fps/index.html',query:{verify:1,...(name==='ALICE'?{online:1}:{}),server:name==='ALICE'?url:url+'/pending',room:name==='ALICE'?'BROWSER':'WRONGROOM',name,map:'ice-arena'},timeoutMs:120000,disableDx12InfoCollection:true,visualCapture:{viewportWidth:1280,viewportHeight:800},failureCaptureExpression:'window.frontline?.snapshot()',interact:async cdp=>{
    const evaluate=async expression=>{const r=await cdp.call('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true});if(r.result?.exceptionDetails)throw Error(r.result.exceptionDetails.exception?.description??r.result.exceptionDetails.text);return r.result?.result?.value;};
    const until=async(expression,label)=>{for(let i=0;i<300;i++){if(await evaluate(expression).catch(()=>false))return;await delay(100);}throw Error(`Timed out ${name}: ${label}`);};
    const key=async(code,key,down)=>cdp.call('Input.dispatchKeyEvent',{type:down?'keyDown':'keyUp',code,key,windowsVirtualKeyCode:key.length===1?key.toUpperCase().charCodeAt(0):0});
    const clickRect=async rect=>{const d=await evaluate('({w:document.querySelector("canvas").width,h:document.querySelector("canvas").height,cw:innerWidth,ch:innerHeight})'),x=(rect.x+rect.width/2)/d.w*d.cw,y=(rect.y+rect.height/2)/d.h*d.ch;await cdp.call('Input.dispatchMouseEvent',{type:'mouseMoved',x,y});await cdp.call('Input.dispatchMouseEvent',{type:'mousePressed',button:'left',clickCount:1,x,y});await cdp.call('Input.dispatchMouseEvent',{type:'mouseReleased',button:'left',clickCount:1,x,y});await delay(80);};
    const click=async text=>{const rect=await evaluate(`frontline.hud().nodes.find(n=>n.type==='GuiButton'&&n.visible&&n.text===${JSON.stringify(text)})?.rect`);assert.ok(rect,`Native GUI: ${text}`);await clickRect(rect);};
    const edit=async(id,value)=>{
      const current=await evaluate(`frontline.hud().connection.fields.find(n=>n.id===${JSON.stringify(id)}).value`),field=await evaluate(`frontline.hud().nodes.find(n=>n.type==='GuiInput'&&n.visible&&n.value===${JSON.stringify(current)})?.rect`);assert.ok(field);await clickRect(field);
      await until(`frontline.hud().connection.focus===${JSON.stringify(id)}`,'native input focus');
      await cdp.call('Input.dispatchKeyEvent',{type:'keyDown',code:'ControlLeft',key:'Control',windowsVirtualKeyCode:17,modifiers:2});await cdp.call('Input.dispatchKeyEvent',{type:'keyDown',code:'KeyA',key:'a',modifiers:2,windowsVirtualKeyCode:65});await cdp.call('Input.dispatchKeyEvent',{type:'keyUp',code:'KeyA',key:'a',modifiers:2,windowsVirtualKeyCode:65});await cdp.call('Input.dispatchKeyEvent',{type:'keyUp',code:'ControlLeft',key:'Control',windowsVirtualKeyCode:17});await cdp.call('Input.insertText',{text:value});
      await until(`frontline.hud().connection.fields.some(n=>n.id===${JSON.stringify(id)}&&n.value===${JSON.stringify(value)})`,'native input editing');
    };
    try{
      await until('window.frontline?.snapshot().frames>3','native GUI ready');
      if(name==='BOB'){
        await click('多人联机');await click('创建或加入房间');await until('frontline.network().active&&!frontline.network().connected&&frontline.hud().nodes.some(n=>n.visible&&n.text===\'断开连接\')','pending connection');
        await click('断开连接');await delay(120);assert.ok(await evaluate('!frontline.network().active&&!frontline.hud().connection.open'));checks.push('canceling a pending connection closes the native GUI without reopening it');
        await click('多人联机');await edit('online-server',url);checks.push('native Engine GUI server address accepts real text editing');
        await edit('online-room','BROWSER');checks.push('native Engine GUI room field accepts real text editing');
        const shot=await cdp.call('Page.captureScreenshot',{format:'png'});writeFileSync(resolve(output,'connection-panel.png'),Buffer.from(shot.result.data,'base64'));await click('创建或加入房间');checks.push('native Engine GUI joins the selected multiplayer room');
      }
      await until('frontline.network().connected','joining server');
      const localId=await evaluate('frontline.snapshot().localPlayerId'),fighter=server.rooms.get('BROWSER').match.fighters[localId];fighter.protection=30;fighter.hp=100;fighter.armor=50;fighter.alive=true;fighter.respawn=0;
      await until('frontline.network().players===2','joining shared room');participants.push({name,cdp,evaluate,until,key});if(participants.length===2){coordination=coordinate();void coordination.then(release,reject);}await gate;
      await evaluate(`document.querySelector('#result').dataset.status='passed';document.querySelector('#result').textContent=JSON.stringify({status:'passed',checks:${JSON.stringify(checks)}});true`);
    }catch(error){try{writeFileSync(resolve(output,`${name}-failure.json`),JSON.stringify({error:String(error),hud:await evaluate('window.frontline?.hud()'),active:await evaluate('({tag:document.activeElement?.tagName,host:document.activeElement?.getAttribute(\'data-haiyue-text-input\'),value:document.activeElement?.value})')},null,2));const shot=await cdp.call('Page.captureScreenshot',{format:'png'});writeFileSync(resolve(output,`${name}-failure.png`),Buffer.from(shot.result.data,'base64'));}catch{/* retain the original failure */}reject(error);throw error;}
  }})));
  for(const result of captureResults)if(result.status==='rejected')throw result.reason;
  const captures=[solo,...captureResults.map(result=>result.value)];
  for(const c of captures)if(c.visualCapture)delete c.visualCapture.pngBase64;
  const git=args=>execFileSync('git',['-c',`safe.directory=${root.replaceAll('\\','/')}`,...args],{cwd:root,encoding:'utf8'}).trim();
  writeFileSync(resolve(output,'report.json'),JSON.stringify({schemaVersion:1,scope:'local multiplayer correctness smoke',generatedAt:new Date().toISOString(),revision:git(['rev-parse','HEAD']),dirty:!!git(['status','--porcelain']),fixture:{protectedHumanSeconds:30},fingerprints,checks,states,captures},null,2));console.log(`Frontline multiplayer: ${checks.length} browser checks passed; ${output}`);
}finally{await coordination?.catch(()=>{});await server.close();}
