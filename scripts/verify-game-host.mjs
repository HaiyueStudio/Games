import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {mkdirSync,readFileSync,readdirSync,writeFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {runChromeWebGpuFixture} from '../../Engine/scripts/webgpu-gate/chrome-runner.mjs';

const root=resolve(import.meta.dirname,'..'),output=resolve(root,'artifacts/game-host');mkdirSync(output,{recursive:true});
const cases=(process.env.GAME_HOST_CASE??'2048,fruit-ninja').split(','),records=[];
const inputs=['scripts/verify-game-host.mjs','rollup.config.js','scripts/rollup-plugin-game-module.mjs','site/game-host.js',...readdirSync(resolve(root,'games/host')).filter(file=>file.endsWith('.ts')).map(file=>'games/host/'+file),'games/session/GameEngine.ts'];
for(const id of cases)inputs.push(...readdirSync(resolve(root,'games',id),{recursive:true}).filter(file=>/\.(?:ts|html|css|js)$/.test(file)).map(file=>'games/'+id+'/'+file));
if(cases.includes('frontline-fps')){const p=JSON.parse(readFileSync(resolve(root,'games/frontline-fps/assets/goldsrc-provenance.json')));inputs.push('games/manifest.json','games/frontline-fps/assets/goldsrc-provenance.json',...p.files.map(f=>'games/frontline-fps/assets/'+f.path));}
const fingerprints=Object.fromEntries(inputs.map(file=>[file,createHash('sha256').update(readFileSync(resolve(root,file))).digest('hex')]));
const result=await runChromeWebGpuFixture({root,fixture:'games/test/fixtures/game-host/index.html',timeoutMs:240000,disableDx12InfoCollection:true,visualCapture:{viewportWidth:1040,viewportHeight:760},interact:async cdp=>{
  const evaluate=async expression=>{const result=await cdp.call('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true});if(result.result?.exceptionDetails)throw new Error(result.result.exceptionDetails.exception?.description??result.result.exceptionDetails.text);return result.result?.result?.value;};
  for(let attempt=0;attempt<100;attempt++){if(await evaluate('!!window.__host'))break;await new Promise(resolve=>setTimeout(resolve,100));}
  for(const id of cases)for(const mode of ['screen','texture']){
    await evaluate(`__host.mount(${JSON.stringify(id)},${JSON.stringify(mode)}).then(()=>true)`);
    const state=await evaluate('({id:__host.router.instance.id,state:__host.router.instance.engine.state,canvas:!!__host.router.instance.canvas,progress:__host.progress})');
    assert.equal(state.id,id);assert.equal(state.state,'ready');assert.equal(state.canvas,true);assert.ok(state.progress.some(progress=>progress.phase==='ready'));
    let combat=null,explosion=null,input=null;
    if(id==='frontline-fps'){
      if(mode==='screen'){
        const delay=ms=>new Promise(done=>setTimeout(done,ms));
        const until=async(expression,label)=>{for(let i=0;i<800;i++){if(await evaluate(expression))return;await delay(20);}throw Error('Hosted FPS: '+label);};
        const click=async(text)=>{const p=await evaluate(`(()=>{const h=frontline.hud(),b=h.nodes.find(n=>n.type==='GuiButton'&&n.visible&&n.text===${JSON.stringify(text)}),r=__host.router.instance.canvas.getBoundingClientRect();return{x:r.x+(b.rect.x+b.rect.width/2)/h.width*r.width,y:r.y+(b.rect.y+b.rect.height/2)/h.height*r.height};})()`);for(const type of ['mousePressed','mouseReleased'])await cdp.call('Input.dispatchMouseEvent',{type,button:'left',buttons:type==='mousePressed'?1:0,clickCount:1,...p});};
        const mouse=async(button,down,buttons)=>cdp.call('Input.dispatchMouseEvent',{type:down?'mousePressed':'mouseReleased',button,buttons,clickCount:1,x:520,y:380});
        await until('frontline.snapshot().frames>1','initial GUI layout');await click('开始对战');await until('frontline.snapshot().input.pointerLocked','native start recognizes shadow-root pointer capture');
        assert.ok(await evaluate('document.pointerLockElement!==__host.router.instance.canvas&&__host.router.instance.canvas.getRootNode().pointerLockElement===__host.router.instance.canvas'),'the outer document retargets capture while the scoped game sees its canvas');
        await until('!frontline.hud().nodes.some(n=>n.visible&&n.text.includes("点击画面锁定鼠标"))','locked hint clears');
        await evaluate('frontline.fixture("target");true');await until('frontline.snapshot().frames>3','target frame');
        const before=await evaluate('frontline.snapshot().fighters[0]');await cdp.call('Input.dispatchMouseEvent',{type:'mouseMoved',x:590,y:410});await until(`Math.abs(frontline.snapshot().fighters[0].yaw-${before.yaw})>.02`,'native mouse turns camera');
        const start=await evaluate('frontline.snapshot().fighters[0].pos');await cdp.call('Input.dispatchKeyEvent',{type:'keyDown',code:'KeyW',key:'w',windowsVirtualKeyCode:87});await until(`Math.hypot(frontline.snapshot().fighters[0].pos.x-${start.x},frontline.snapshot().fighters[0].pos.z-${start.z})>.15`,'keyboard movement in the shadow game');await cdp.call('Input.dispatchKeyEvent',{type:'keyUp',code:'KeyW',key:'w',windowsVirtualKeyCode:87});
        const clip=await evaluate('frontline.snapshot().fighters[0].ammo.rifle.clip');await mouse('right',true,2);await mouse('left',true,3);await until(`frontline.snapshot().fighters[0].ammo.rifle.clip<${clip}&&frontline.snapshot().fighters[0].aiming`,'left click fires while right click aims');await mouse('left',false,2);await mouse('right',false,0);
        const released=await evaluate('frontline.snapshot().fighters[0].ammo.rifle.clip');await delay(220);assert.equal(await evaluate('frontline.snapshot().fighters[0].ammo.rifle.clip'),released,'mouseup releases held firing in the shadow game');
        for(const type of ['keyDown','keyUp'])await cdp.call('Input.dispatchKeyEvent',{type,code:'KeyF',key:'f',windowsVirtualKeyCode:70});await until('frontline.snapshot().input.fullscreen','scoped fullscreen owner');await evaluate('document.exitFullscreen().then(()=>true)');await until('!frontline.snapshot().input.fullscreen','fullscreen release');
        await evaluate('document.exitPointerLock();true');await until('frontline.snapshot().phase==="paused"&&!frontline.snapshot().input.pointerLocked','pointerlockchange reaches game and pauses');const paused=await evaluate('frontline.snapshot().time');await delay(180);assert.equal(await evaluate('frontline.snapshot().time'),paused,'pause stops the entire offline match');
        await click('继续对战');await until('frontline.snapshot().phase==="playing"&&frontline.snapshot().input.pointerLocked','native resume reacquires capture');
        input=await evaluate('({input:frontline.snapshot().input,characters:frontline.snapshot().rendering.instances.characterModels,errors:frontline.snapshot().errors})');assert.equal(new Set(input.characters).size,9);assert.deepEqual(input.errors,[]);
        await evaluate('frontline.fixture("target");true');await delay(100);let screenshot=await cdp.call('Page.captureScreenshot',{format:'png'});writeFileSync(resolve(output,'frontline-hd-character.png'),Buffer.from(screenshot.result.data,'base64'));
        await evaluate('frontline.fixture("roster");true');await delay(150);await evaluate('frontline.freeze();true');screenshot=await cdp.call('Page.captureScreenshot',{format:'png'});writeFileSync(resolve(output,'frontline-hd-roster.png'),Buffer.from(screenshot.result.data,'base64'));await evaluate('frontline.unfreeze();true');
      }
      await evaluate('frontline.fixture("wall");frontline.control(0,"external");frontline.start();frontline.command(0,{fire:true});true');
      for(let attempt=0;attempt<150;attempt++){combat=await evaluate('frontline.snapshot()');if(combat.rendering.combat.bulletMarks.length&&combat.rendering.combat.gpuParticles>0)break;await new Promise(resolve=>setTimeout(resolve,50));}
      assert.ok(combat.rendering.combat.bulletMarks.length>0,`${mode}: actual wall impact`);assert.ok(combat.rendering.combat.gpuParticles>0,`${mode}: Engine particle pass rendered`);assert.deepEqual(combat.errors,[]);combat=combat.rendering.combat;
      await evaluate('frontline.fixture("grenade");frontline.start();true');
      for(let attempt=0;attempt<150;attempt++){explosion=await evaluate('frontline.snapshot()');if(explosion.rendering.combat.explosions.fireParticles>0&&explosion.rendering.combat.explosions.smokeParticles>0){await evaluate('frontline.freeze();true');break;}await new Promise(resolve=>setTimeout(resolve,20));}
      assert.ok(explosion.rendering.combat.explosions.fireParticles>0&&explosion.rendering.combat.explosions.smokeParticles>0,`${mode}: native explosion particle layers`);assert.ok(explosion.audio.ready&&explosion.audio.buffers===9,`${mode}: original audio decoded in the scoped Engine mixer`);assert.deepEqual(explosion.errors,[]);explosion=explosion.rendering.combat.explosions;
    }
    const texture=mode==='texture'?await evaluate('__host.texture()'):null;
    if(texture)assert.ok(texture.colors>20,`${id} actual RTT contains rendered game pixels, not only a clear color`);
    await evaluate('window.__lastEngine=__host.router.instance.engine;window.__lastFrontline=window.frontline;__host.dispose();true');
    assert.equal(await evaluate('__lastEngine.state'),'destroyed',`${id} releases its Engine on unmount`);
    assert.equal(await evaluate('document.querySelectorAll("iframe").length'),0);
    if(id==='frontline-fps'){const sound=await evaluate('__lastFrontline.snapshot().audio');assert.ok(sound.disposed&&sound.buffers===0&&sound.voices===0,`${mode}: Engine audio releases buffers and voices on unmount`);}await evaluate('delete window.__lastFrontline;true');
    records.push({id,mode,texture,input,combat,explosion,resources:state.progress.at(-1)});console.log(`${id} ${mode}: mounted, rendered, disposed`);
  }
  await evaluate(`document.querySelector('#result').dataset.status='passed';document.querySelector('#result').textContent=JSON.stringify({status:'passed'})`);
}});
writeFileSync(resolve(output,'modules.png'),Buffer.from(result.visualCapture.pngBase64,'base64'));delete result.visualCapture.pngBase64;
writeFileSync(resolve(output,'modules.json'),JSON.stringify({...result,generatedAt:new Date().toISOString(),cases,records,fingerprints,revision:execFileSync('git',['-c','safe.directory='+root.replaceAll('\\','/'),'rev-parse','HEAD'],{cwd:root,encoding:'utf8'}).trim(),dirtyWorkingTree:!!execFileSync('git',['-c','safe.directory='+root.replaceAll('\\','/'),'status','--porcelain'],{cwd:root,encoding:'utf8'}).trim()},null,2));
