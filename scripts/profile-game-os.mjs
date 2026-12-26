import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { runChromeWebGpuFixture } from '../../Engine/scripts/webgpu-gate/chrome-runner.mjs';

const root = resolve(import.meta.dirname, '..'), label = process.env.GAME_OS_PROFILE ?? 'diagnostic';
if (!/^[a-z0-9-]+$/.test(label)) throw new Error('Invalid diagnostic label');
const output = resolve(root, 'artifacts/game-os-performance', label); mkdirSync(output, { recursive: true });
const throttle = Number(process.env.GAME_OS_CPU_RATE ?? 1);
if (!Number.isFinite(throttle) || throttle < 1 || throttle > 20) throw new Error('Invalid CPU throttle');
const files = ['site/app.js', 'site/gamepad.js', 'games/manifest.json', 'scripts/profile-game-os.mjs', 'rollup.gamepad.config.js',
  ...JSON.parse(readFileSync(resolve(root, 'games/manifest.json'), 'utf8')).entries.filter(game => game.launcher !== false).map(game => 'site/' + game.thumbnail),
  ...readdirSync(resolve(root, 'games/launcher')).filter(file => file.endsWith('.ts')).map(file => 'games/launcher/' + file),
  ...readdirSync(resolve(root, 'site/core')).filter(file => file.endsWith('.js')).map(file => 'site/core/' + file)];
const provenance = { schemaVersion: 1, classification: 'local-diagnostic', label, generatedAt: new Date().toISOString(),
  throttle, revision: execFileSync('git', ['-c', 'safe.directory=' + root.replaceAll('\\', '/'), 'rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim(),
  dirtyWorkingTree: !!execFileSync('git', ['-c', 'safe.directory=' + root.replaceAll('\\', '/'), 'status', '--porcelain'], { cwd: root, encoding: 'utf8' }).trim(),
  fingerprints: Object.fromEntries(files.map(file => [file, createHash('sha256').update(readFileSync(resolve(root, file))).digest('hex')])) };
const records = [], delay = milliseconds => new Promise(done => setTimeout(done, milliseconds));
const result = await runChromeWebGpuFixture({ root, fixture: 'index.html', query: { verify: 1 }, timeoutMs: 240000,
  disableDx12InfoCollection: true, visualCapture: { viewportWidth: 1440, viewportHeight: 1000 }, interact: async cdp => {
    const evaluate = async expression => {
      const response = await cdp.call('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
      if (response.result?.exceptionDetails) throw new Error(response.result.exceptionDetails.exception?.description ?? response.result.exceptionDetails.text);
      return response.result?.result?.value;
    };
    for (let attempt = 0; attempt < 600 && !await evaluate('window.__gameOS?.ready&&__gameOS.frames>8'); attempt++) await delay(100);
    if (!await evaluate('window.__gameOS?.ready')) throw new Error('Game OS did not initialize');
    const loaded = '(()=>{const state=__gameOS;return state.backdrop.current && state.artwork.cards.length && state.artwork.cards.every(card=>card.ready)})()';
    for (let attempt = 0; attempt < 100 && !await evaluate(loaded); attempt++) await delay(100);
    if (!await evaluate(loaded)) throw new Error('Initial wallpaper or card previews did not load');
    await delay(1000);
    await cdp.call('Profiler.enable'); await cdp.call('Profiler.setSamplingInterval', { interval: 500 });
    const throttled = await cdp.call('Emulation.setCPUThrottlingRate', { rate: throttle });
    if (throttled.error) throw new Error(throttled.error.message);
    const shelf = await evaluate('__gameOS.shelf');
    const phases = ['idle', 'hover', 'settled', 'switch', 'wheel'];
    await evaluate(`(()=>{
      const copy=GPUCommandEncoder.prototype.copyTextureToTexture, upload=GPUQueue.prototype.copyExternalImageToTexture;
      GPUCommandEncoder.prototype.copyTextureToTexture=function(src,dst,size){
        if(dst.texture.label==='Game OS card hover source')window.__copies+=(size.width??size[0])*(size.height??size[1]);
        return copy.call(this,src,dst,size);
      };
      GPUQueue.prototype.copyExternalImageToTexture=function(src,dst,size){
        const start=performance.now();upload.call(this,src,dst,size);
        if(dst.texture.label?.startsWith('Game OS'))window.__uploads?.push({label:dst.texture.label,ms:performance.now()-start});
      };
      const write=GPUQueue.prototype.writeTexture;
      GPUQueue.prototype.writeTexture=function(dst,...args){
        const start=performance.now();write.call(this,dst,...args);
        if(dst.texture.label?.startsWith('Game OS'))window.__uploads?.push({label:dst.texture.label,ms:performance.now()-start});
      };
    })()`);
    for (const phase of phases) {
      if (phase === 'idle') await cdp.call('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 8, y: 80, button: 'none', buttons: 0 });
      if (phase === 'hover') {
        const card = await evaluate('(()=>{const state=__gameOS;return state.nodes.find(node=>node.id==="game-"+state.games[2])})()');
        await cdp.call('Input.dispatchMouseEvent', { type: 'mouseMoved', x: card.rect.x + card.rect.width / 2, y: card.rect.y + card.rect.height / 2, button: 'none', buttons: 0 });
      }
      if (phase === 'switch') await cdp.call('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 8, y: 80, button: 'none', buttons: 0 });
      await evaluate('window.__copies=0;window.__uploads=[]');
      await cdp.call('Profiler.start');
      const run = evaluate(`new Promise(resolve=>{const intervals=[];let previous=performance.now();const start=previous;function frame(now){intervals.push(now-previous);previous=now;if(now-start<${['switch','wheel'].includes(phase)?4000:2500})requestAnimationFrame(frame);else resolve(intervals);}requestAnimationFrame(frame);})`);
      if (phase === 'switch' || phase === 'wheel') {
        const start = performance.now();
        for (let i = 0; i < 16; i++) {
          await delay(Math.max(0, start + i * 200 - performance.now()));
          if (phase === 'switch') for (const type of ['keyDown','keyUp']) await cdp.call('Input.dispatchKeyEvent', { type, key:'ArrowRight', code:'ArrowRight', windowsVirtualKeyCode:39 });
          else await cdp.call('Input.dispatchMouseEvent', { type:'mouseWheel', x:shelf.x+shelf.width/2, y:shelf.y+shelf.height/2, deltaX:i<8?430:-430, deltaY:0 });
        }
      }
      const frames = await run;
      const profile = (await cdp.call('Profiler.stop')).result.profile;
      writeFileSync(resolve(output, phase + '.cpuprofile'), JSON.stringify(profile));
      const sorted = frames.slice(1).sort((first, second) => first - second), total = sorted.reduce((sum, value) => sum + value, 0);
      const hot = profile.nodes.filter(node => node.hitCount).sort((first, second) => second.hitCount - first.hitCount).slice(0, 12).map(node => ({ function: node.callFrame.functionName, samples: node.hitCount, url: node.callFrame.url, line: node.callFrame.lineNumber + 1 }));
      const record = { phase, frames: sorted.length, frameMeanMs: total / sorted.length, frameP95Ms: sorted[Math.floor(sorted.length * .95)], fps: sorted.length * 1000 / total, hot };
      Object.assign(record, { over25ms: sorted.filter(ms => ms > 25).length, maxMs: sorted.at(-1), profileMs: (profile.endTime - profile.startTime) / 1000 },
        await evaluate('(()=>{const state=__gameOS;return {copies:__copies,uploads:__uploads,scrollX:state.shelf.scrollX,selected:state.selected,backdrop:state.backdrop.gpu}})()'));
      if (phase === 'switch' && (record.selected !== await evaluate('__gameOS.games[16]') || !record.scrollX)) throw new Error('Keyboard workload did not reach the expected card');
      if (phase === 'wheel' && !record.uploads.some(upload => upload.label === 'Game OS card preview slot')) throw new Error('Wheel workload did not stream any new cards');
      records.push(record); console.log(JSON.stringify({...record,hot:hot.slice(0,3),uploads:record.uploads.length}));
    }
    await evaluate(`(()=>{const result=document.createElement('pre');result.id='result';result.hidden=true;result.dataset.status='passed';result.textContent=JSON.stringify({status:'passed'});document.body.append(result);})()`);
  } });
writeFileSync(resolve(output, 'screen.png'), Buffer.from(result.visualCapture.pngBase64, 'base64')); delete result.visualCapture.pngBase64;
writeFileSync(resolve(output, 'diagnostic.json'), JSON.stringify({ ...result, provenance, records }, null, 2));
