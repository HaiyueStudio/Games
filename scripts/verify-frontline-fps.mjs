import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdirSync,readFileSync,readdirSync,writeFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {execFileSync} from 'node:child_process';
import {runChromeWebGpuFixture} from '../../Engine/scripts/webgpu-gate/chrome-runner.mjs';

const root=resolve(import.meta.dirname,'..'),output=resolve(root,'artifacts/frontline-fps');mkdirSync(output,{recursive:true});
const files=['scripts/verify-frontline-fps.mjs','games/manifest.json','games/session/GameEngine.ts','games/shared/ui/GameHud.ts','games/gamepad/profiles.ts',...readdirSync(resolve(root,'games/frontline-fps'),{recursive:true}).filter(f=>/\.(ts|html|glb|json|png)$/.test(f)).map(f=>`games/frontline-fps/${f.replaceAll('\\','/')}`)];
const fingerprints=Object.fromEntries(files.map(f=>[f,createHash('sha256').update(readFileSync(resolve(root,f))).digest('hex')]));
const checks=[],states={};
const result=await runChromeWebGpuFixture({root,fixture:'games/frontline-fps/index.html',query:{verify:1,seed:42},timeoutMs:120000,disableDx12InfoCollection:true,
  visualCapture:{viewportWidth:1280,viewportHeight:800},failureCaptureExpression:'window.frontline?.snapshot()',interact:async cdp=>{
    const evaluate=async expression=>{const r=await cdp.call('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true});if(r.result?.exceptionDetails)throw Error(r.result.exceptionDetails.exception?.description??r.result.exceptionDetails.text);return r.result?.result?.value;};
    const delay=ms=>new Promise(done=>setTimeout(done,ms));
    const until=async(expression,label)=>{for(let i=0;i<300;i++){if(await evaluate(expression).catch(()=>false))return;await delay(100);}throw Error(`Timed out: ${label}`);};
    const check=(condition,label)=>{assert.ok(condition,label);checks.push(label);};
    const shot=async name=>{const r=await cdp.call('Page.captureScreenshot',{format:'png'});writeFileSync(resolve(output,`${name}.png`),Buffer.from(r.result.data,'base64'));};
    const key=async(code,key,down)=>cdp.call('Input.dispatchKeyEvent',{type:down?'keyDown':'keyUp',code,key,windowsVirtualKeyCode:key.length===1?key.toUpperCase().charCodeAt(0):0});
    const click=async text=>{
      const r=await evaluate(`frontline.hud().nodes.find(n=>n.type==='GuiButton'&&n.visible&&n.text===${JSON.stringify(text)})?.rect`);assert.ok(r,`native GUI button ${text}`);
      // GUI viewport is in actual render pixels, CDP input uses CSS pixels.
      const bounds=await evaluate('({w:document.querySelector("canvas").width,h:document.querySelector("canvas").height,cw:innerWidth,ch:innerHeight})');
      const x=(r.x+r.width/2)/bounds.w*bounds.cw,y=(r.y+r.height/2)/bounds.h*bounds.ch;
      await cdp.call('Input.dispatchMouseEvent',{type:'mouseMoved',x,y});await cdp.call('Input.dispatchMouseEvent',{type:'mousePressed',button:'left',clickCount:1,x,y});await cdp.call('Input.dispatchMouseEvent',{type:'mouseReleased',button:'left',clickCount:1,x,y});await delay(100);
    };
    await until('window.frontline?.snapshot().frames>3','engine and native HUD');
    const initial=await evaluate('frontline.snapshot()');check(initial.rendering.loadedModels===13&&new Set(initial.rendering.instances.characterModels).size===9,'nine actual HD character GLBs and four weapon sources loaded');check(initial.rendering.nativeGui,'HUD uses Engine GUI');
    check(initial.rendering.instances.viewMeshes.every(n=>n>0)&&initial.rendering.instances.worldMeshes.every(n=>n>0)&&initial.rendering.instances.grenadeMeshes>0,'all view/world/throwable model instances retain their mesh hierarchy');
    check(await evaluate('document.querySelectorAll("button").length===0'),'no DOM game HUD controls');await shot('menu');
    await click('冰域 · ICE');check(await evaluate('frontline.snapshot().map==="ice-arena"'),'native map selection updates scene');
    await click('开始对战');await until('frontline.snapshot().phase==="playing"','GUI start');
    await until('document.pointerLockElement===document.querySelector("canvas")','first-person mouse lock');
    await shot('ice-start');
    const walkingStart=await evaluate('frontline.snapshot().fighters[0].pos.z');
    await key('KeyW','w',true);await delay(120);await key('KeyW','w',false);
    check(await evaluate(`frontline.snapshot().fighters[0].pos.z<${walkingStart}-.1`),'browser keyboard movement under pointer lock');
    await cdp.call('Input.dispatchMouseEvent',{type:'mousePressed',button:'left',clickCount:1,x:640,y:400});await delay(140);
    await cdp.call('Input.dispatchMouseEvent',{type:'mouseReleased',button:'left',clickCount:1,x:640,y:400});
    check(await evaluate('frontline.snapshot().fighters[0].ammo.rifle.clip<30'),'browser mouse fire under pointer lock');
    const yaw=await evaluate('frontline.snapshot().fighters[0].yaw');
    await cdp.call('Input.dispatchMouseEvent',{type:'mouseMoved',x:672,y:404});await delay(90);
    check(await evaluate(`Math.abs(frontline.snapshot().fighters[0].yaw-${yaw})>.001`),'browser mouse movement rotates first-person camera');
    await key('Digit2','2',true);await key('Digit2','2',false);await delay(100);check(await evaluate('frontline.snapshot().fighters[0].weapon==="pistol"'),'keyboard weapon switch');
    await evaluate('frontline.control(0,"external");frontline.command(0,{forward:1,yaw:0});true');const before=await evaluate('frontline.snapshot().fighters[0].pos.z');await delay(200);
    check(await evaluate(`frontline.snapshot().fighters[0].pos.z<${before}-.1`),'external AI movement command reaches authoritative simulation');
    await evaluate('frontline.command(0,{fire:true});true');await delay(180);check(await evaluate('frontline.snapshot().fighters[0].ammo.pistol.clip<12'),'external AI fire consumes ammunition');
    await evaluate('frontline.command(0,{grenade:true});true');await until('frontline.snapshot().grenades.length>0','grenade spawned');check(true,'grenade inventory and projectile');
    await evaluate('frontline.command(0,{reload:true});true');await until('frontline.snapshot().fighters[0].reload>0','reload begins');
    await delay(1600);check(await evaluate('frontline.snapshot().fighters[0].ammo.pistol.clip===12'),'reload transfers reserve into magazine');
    await shot('ice-player');
    await evaluate('frontline.control(0,"ai");frontline.step(3600);frontline.pause();true');
    states.ice=await evaluate('frontline.snapshot()');check(states.ice.scores[0]+states.ice.scores[1]>0,'Ice Arena AI teams engage and score');await shot('ice-ai');
    const frozen=states.ice.time;await delay(180);check(await evaluate(`frontline.snapshot().time===${frozen}`),'pause freezes match');
    await evaluate('frontline.menu();true');await click('沙城 · DUST');await click('开始对战');
    await evaluate('frontline.control(0,"ai");frontline.step(5400);frontline.observe(5);true');await delay(150);
    states.dust=await evaluate('frontline.snapshot()');check(states.dust.scores[0]+states.dust.scores[1]>0,'Dust Route AI teams navigate and score');
    await evaluate('frontline.observe(frontline.snapshot().fighters.filter(p=>p.alive).sort((a,b)=>b.pos.x-a.pos.x)[0].id);true');await delay(100);await shot('dust-ai');
    check(states.dust.errors.length===0,'no uncaptured WebGPU validation errors');
    await evaluate('frontline.pause();true');await click('继续对战');await key('KeyP','p',true);await key('KeyP','p',false);await delay(50);
    check(await evaluate('frontline.snapshot().fighters[0].controller==="human"'),'keyboard AI takeover returns player control');
    await evaluate('frontline.dispose();true');check(await evaluate('window.frontline===undefined'),'dispose removes public controller bridge');
    await evaluate(`document.querySelector('#result').dataset.status='passed';document.querySelector('#result').textContent=JSON.stringify({status:'passed',checks:${JSON.stringify(checks)}});true`);
  }});
if(result.visualCapture?.pngBase64){writeFileSync(resolve(output,'final.png'),Buffer.from(result.visualCapture.pngBase64,'base64'));delete result.visualCapture.pngBase64;}
const git=args=>execFileSync('git',['-c',`safe.directory=${root.replaceAll('\\','/')}`,...args],{cwd:root,encoding:'utf8'}).trim();
const delivered=new Map(result.httpProvenance.files.map(file=>[file.sourcePath,file]));
const assets=[...JSON.parse(readFileSync(resolve(root,'games/frontline-fps/assets/provenance.json'))).files.filter(a=>a.path!=='models/soldier.glb'),...JSON.parse(readFileSync(resolve(root,'games/frontline-fps/assets/goldsrc-provenance.json'))).files];
for(const asset of assets){const record=delivered.get(`games/frontline-fps/assets/${asset.path}`);assert.ok(record,`model dependency served: ${asset.path}`);assert.equal(record.byteLength,asset.bytes);assert.equal(record.sha256,asset.sha256);}
checks.push('all GLBs and external colormap delivered with exact recorded bytes and hashes');
writeFileSync(resolve(output,'report.json'),JSON.stringify({schemaVersion:1,generatedAt:new Date().toISOString(),revision:git(['rev-parse','HEAD']),dirty:!!git(['status','--porcelain']),fingerprints,checks,states,result},null,2));
console.log(`Frontline FPS browser: ${checks.length} checks passed; evidence: ${output}`);
