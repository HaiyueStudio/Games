import assert from 'node:assert/strict';
import {readFileSync,readdirSync,writeFileSync,mkdirSync} from 'node:fs';
import {resolve} from 'node:path';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {runChromeWebGpuFixture} from '../../../Engine/scripts/webgpu-gate/chrome-runner.mjs';

const root=resolve(import.meta.dirname,'../..'),out=resolve(root,'artifacts/frontline-grip/browser');mkdirSync(out,{recursive:true});
const inputs=['games/frontline-fps/verify-grip.mjs','games/frontline-fps/bundle.js','site/game-host.js','games/manifest.json',...readdirSync(resolve(root,'games/frontline-fps'),{recursive:true}).filter(p=>/\.(?:ts|glb|json)$/.test(p)&&!/^server[\\/]dist[\\/]/.test(p)).map(p=>'games/frontline-fps/'+p.replaceAll('\\','/'))];
const fingerprints=Object.fromEntries(inputs.map(p=>[p,createHash('sha256').update(readFileSync(resolve(root,p))).digest('hex')])),checks=[],states={};
const result=await runChromeWebGpuFixture({root,fixture:'games/test/fixtures/game-host/index.html',timeoutMs:180000,disableDx12InfoCollection:true,visualCapture:{viewportWidth:1440,viewportHeight:900},interact:async cdp=>{
 const evaluate=async expression=>{const r=await cdp.call('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true});if(r.result?.exceptionDetails)throw Error(r.result.exceptionDetails.exception?.description??r.result.exceptionDetails.text);return r.result?.result?.value;};
 const delay=ms=>new Promise(done=>setTimeout(done,ms));const until=async(expression,label)=>{for(let i=0;i<800;i++){if(await evaluate(expression))return;await delay(20);}throw Error('Grip verification timed out: '+label);};
 const check=(value,label)=>{assert.ok(value,label);checks.push(label);};
 const capture=async(name)=>{states[name]=await evaluate('frontline.freeze()');writeFileSync(resolve(out,name+'.json'),JSON.stringify(states[name],null,2));const r=await cdp.call('Page.captureScreenshot',{format:'png'});writeFileSync(resolve(out,name+'.png'),Buffer.from(r.result.data,'base64'));};
 await until('!!window.__host','game host');await evaluate('__host.mount("frontline-fps","screen").then(()=>true)');await until('frontline.snapshot().frames>2','initial frame');
 const roster=async(name,command)=>{
  const frame=await evaluate('frontline.snapshot().frames');
  await evaluate(`frontline.freeze();frontline.fixture('roster');for(let i=0;i<9;i++)frontline.command(i,${JSON.stringify(command)});frontline.step(2);frontline.unfreeze();true`);
  const expected=command.forward?(command.crouch?'CrouchWalk':'Walk'):'Idle';
  await until(`frontline.snapshot().frames>${frame}&&frontline.snapshot().rendering.instances.grips.slice(0,9).every(g=>g.locomotion==='${expected}'&&g.weapon==='${command.weapon}')&&(frontline.freeze(),true)`,'roster command and draw');await capture(name);
  const grips=states[name].rendering.instances.grips.slice(0,9);check(grips.every(g=>g.rightError<.01&&g.leftError<.01),`${name}: all nine real skeletons keep both palms within 1 cm of weapon grips`);
  if(command.forward)check(grips.every(g=>g.locomotion===(command.crouch?'CrouchWalk':'Walk')),`${name}: moving legs continue while armed upper body stays posed`);
  check(states[name].errors.length===0,`${name}: no WebGPU validation errors`);
 };
 await roster('standing',{weapon:'rifle',yaw:Math.PI});await roster('walking',{weapon:'rifle',yaw:Math.PI,forward:.4});await roster('crouch-walk',{weapon:'rifle',yaw:Math.PI,forward:.3,crouch:true});
 await roster('pistol',{weapon:'pistol',yaw:Math.PI,forward:.25});await roster('sniper',{weapon:'sniper',yaw:Math.PI,forward:.25});await roster('aim-up',{weapon:'rifle',yaw:Math.PI,pitch:.45});
 // Native GPU close-ups of an actual opponent, with the observer moved by the normal control bridge.
 await evaluate('frontline.fixture("target");frontline.control(0,"external");frontline.unfreeze();true');
 await until('(frontline.command(0,{forward:1,yaw:0,pitch:-.12}),frontline.snapshot().fighters[0].pos.z<6.8&&(frontline.freeze(),true))','observer walks to close-up position');
 const closeup=async(name,weapon,crouch=false)=>{
  const frame=await evaluate('frontline.snapshot().frames');await evaluate(`frontline.command(0,{});frontline.command(5,{weapon:'${weapon}',crouch:${crouch},forward:.15,yaw:Math.PI,pitch:0});frontline.step(2);frontline.unfreeze();true`);
  await until(`frontline.snapshot().frames>${frame}&&frontline.snapshot().fighters[5].crouch===${crouch}&&frontline.snapshot().rendering.instances.grips[5].weapon==='${weapon}'&&(frontline.freeze(),true)`,'close-up command and draw');await capture(name);const g=states[name].rendering.instances.grips[5];check(g.rightError<.01&&g.leftError<.01,`${name}: visible weapon and hands remain attached`);
 };
 await closeup('rifle-close','rifle');await closeup('pistol-close','pistol');await closeup('sniper-close','sniper');await closeup('crouch-close','rifle',true);
 await evaluate('frontline.unfreeze();frontline.fixture("target");frontline.control(0,"external");frontline.command(5,{fire:true,yaw:Math.PI});true');await until('frontline.snapshot().fighters[5].ammo.rifle.clip<30&&frontline.snapshot().rendering.instances.grips[5].holding==="RifleFire"&&(frontline.freeze(),true)','world weapon shot');check(true,'firing uses the armed upper-body shot clip');
 await evaluate('frontline.command(5,{reload:true,yaw:Math.PI});frontline.unfreeze();true');await until('frontline.snapshot().fighters[5].reload>0&&frontline.snapshot().rendering.instances.grips[5].holding==="RifleReload"','reload animation');await capture('reload');check(states.reload.rendering.instances.grips[5].rightError<.01,'reload keeps the weapon attached to the right palm while freeing the support hand');
 // First-person arms must use the observed fighter's actual HD geometry and skin.
 await evaluate('frontline.fixture("target");frontline.control(0,"external");true');
 const view=async(id,weapon,{pitch=-.065,crouch=false,suffix=''}={})=>{
  const frame=await evaluate('frontline.snapshot().frames');
  const command=JSON.stringify({weapon,yaw:0,pitch,crouch});
  await evaluate(`frontline.observe(${id});frontline.command(${id},${command});frontline.unfreeze();true`);
  await until(`(()=>{
    frontline.command(${id},${command});
    const {frames,fighters,rendering}=frontline.snapshot(), player=fighters[${id}];
    return frames>${frame}&&player.weapon==='${weapon}'&&player.switching<=0&&player.crouch===${crouch}&&Math.abs(player.pitch-(${pitch}))<.001&&rendering.instances.firstPersonArms?.character===rendering.instances.characterModels[${id}]&&(frontline.freeze(),true);
  })()`,'first person character and weapon');
  const state=await evaluate('frontline.snapshot()'),arms=state.rendering.instances.firstPersonArms,name=`view-${arms.character}-${weapon}${suffix}`;await capture(name);
  check(arms.meshes>0&&arms.triangles>100&&arms.textured&&arms.skinned,`${name}: actual HD sleeve, glove and finger geometry uses the current character textures and animated skin`);
  check(state.errors.length===0,`${name}: no WebGPU validation errors`);
  return state.rendering.instances.grips[id];
 };
 for(let id=0;id<9;id++)await view(id,'rifle');
 const levelPistol=await view(0,'pistol');
 const raisedPistol=await view(0,'pistol',{pitch:.7,suffix:'-aim-up'});
 check([...raisedPistol.leftPalm,...raisedPistol.rightPalm].every((value,i)=>Math.abs(value-[...levelPistol.leftPalm,...levelPistol.rightPalm][i])<.001),'looking up does not twist the first-person wrists a second time');
 await view(0,'rifle',{crouch:true,suffix:'-crouch'});
 await view(0,'sniper');
 await evaluate('frontline.command(0,{fire:true});frontline.unfreeze();true');await until('frontline.snapshot().fighters[0].ammo.sniper.clip<5&&(frontline.freeze(),true)','first person shot');
 await evaluate('frontline.command(0,{reload:true});frontline.unfreeze();true');await until('frontline.snapshot().fighters[0].reload>0&&frontline.snapshot().fighters[0].reload<2.4&&frontline.snapshot().rendering.instances.grips[0].holding==="RifleReload"&&(frontline.freeze(),true)','first person reload');await capture('view-urban-reload');check(states['view-urban-reload'].rendering.instances.firstPersonArms.character==='urban','first person reload retains the same current-player HD arms');
 await evaluate('frontline.dispose();__host.dispose();true');check(await evaluate('__host.router.instance===null'),'host disposal releases the posed character instance');await evaluate(`document.querySelector('#result').dataset.status='passed';document.querySelector('#result').textContent=JSON.stringify({status:'passed'});true`);
}});
if(result.visualCapture)delete result.visualCapture.pngBase64;
writeFileSync(resolve(out,'report.json'),JSON.stringify({schemaVersion:1,scope:'native hosted character grip and real skeleton/weapon alignment',revision:execFileSync('git',['rev-parse','HEAD'],{cwd:root,encoding:'utf8'}).trim(),dirty:!!execFileSync('git',['status','--porcelain'],{cwd:root,encoding:'utf8'}).trim(),generatedAt:new Date().toISOString(),fingerprints,checks,states,result},null,2));console.log(`Frontline grip: ${checks.length} native browser checks passed; ${out}`);
