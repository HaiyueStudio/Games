import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { runChromeWebGpuFixture } from '../../../Engine/scripts/webgpu-gate/chrome-runner.mjs';
import { decodePng } from '../../scripts/png-rgba.mjs';

const root = resolve(import.meta.dirname, '../..');
const output = resolve(root, 'artifacts/dafeiyu/editor-transition');
mkdirSync(output, { recursive: true });
const checks = [];
const result = await runChromeWebGpuFixture({
  root, fixture: 'games/dafeiyu/index.html', query: { verify: 1, start: 'coral' }, timeoutMs: 90000,
  disableDx12InfoCollection: true, visualCapture: { viewportWidth: 1200, viewportHeight: 800 },
  interact: async cdp => {
    const evaluate = async expression => {
      const response = await cdp.call('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
      assert.ok(!response.result.exceptionDetails, response.result.exceptionDetails?.exception?.description);
      return response.result.result.value;
    };
    const ready = async expression => {
      const deadline = Date.now() + 15000;
      while (!await evaluate(expression)) {
        assert.ok(Date.now() < deadline, expression);
        await new Promise(resolve => setTimeout(resolve, 30));
      }
    };
    const frame = () => evaluate('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))');
    const click = async id => {
      await ready(`!__dafeiyu.transition && __dafeiyu.hud.some(node => node.visible && !node.disabled && (node.id === ${JSON.stringify(id)} || node.text === ${JSON.stringify(id)}))`);
      const rect = await evaluate(`__dafeiyu.hud.find(node => node.visible && (node.id === ${JSON.stringify(id)} || node.text === ${JSON.stringify(id)})).rect`);
      await tap(rect.x + rect.width / 2, rect.y + rect.height / 2);
    };
    const tap = async (x, y) => {
      await cdp.call('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
      await cdp.call('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', buttons: 1, clickCount: 1 });
      await cdp.call('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', buttons: 0, clickCount: 1 });
      await frame();
    };
    const key = async code => {
      await ready('!__dafeiyu.transition');
      await cdp.call('Input.dispatchKeyEvent', { type: 'keyDown', code, key: code });
      await cdp.call('Input.dispatchKeyEvent', { type: 'keyUp', code, key: code });
      await frame();
    };
    const screenshot = async name => {
      await frame();
      const response = await cdp.call('Page.captureScreenshot', { format: 'png' });
      const bytes = Buffer.from(response.result.data, 'base64');
      writeFileSync(resolve(output, name + '.png'), bytes);
      return bytes;
    };
    const artPixels = bytes => {
      const { width, height, data } = decodePng(bytes);
      return [[.75, .2], [.9, .4], [.8, .7], [.95, .8]].map(([x, y]) => {
        const offset = 4 * (Math.floor(y * height) * width + Math.floor(x * width));
        return Array.from(data.subarray(offset, offset + 4));
      });
    };
    await ready('window.__dafeiyu?.mode === "home"');
    await click('新游戏'); await click('存档 1 · 空存档');
    await ready('__dafeiyu.current === "coral-bay" && __dafeiyu.bounds.cell > 0');
    await key('Enter');
    await ready('__dafeiyu.current === "first-dive" && !__dafeiyu.transition');
    await key('ArrowRight');
    await click('tool-pause'); await click('返回首页');
    await click('编辑器');
    await ready('__dafeiyu.mode === "editor" && __dafeiyu.bounds.cell > 0');
    await click('›');
    await ready('__dafeiyu.editing === "room-1"');
    const brush = await evaluate('__dafeiyu.editorPalette.indexOf("box")');
    assert.ok(brush >= 0);
    await click('editor-palette-' + brush);
    const board = await evaluate('__dafeiyu.bounds');
    await tap(board.x + 4.5 * board.cell, board.y + 4.5 * board.cell);
    await ready('__dafeiyu.editor.rooms[1].tiles.some(tile => tile.name === "box" && tile.x === 4 && tile.y === 4)');
    await screenshot('edited-room');
    await click('editor-home');
    await ready('__dafeiyu.mode === "home" && __dafeiyu.bounds.cell === 0');
    const home = artPixels(await screenshot('home'));
    await evaluate(`(() => {
      const request = window.fetch;
      window.roomGate = { active: true, held: false, fail: false, path: '/levels/first-dive.l' };
      window.fetch = async function(input, options) {
        const path = new URL(input instanceof Request ? input.url : String(input), location.href).pathname;
        if (roomGate.active && path.endsWith(roomGate.path)) {
          roomGate.held = true;
          await new Promise(resolve => { roomGate.release = resolve; });
          if (roomGate.fail) return new Response('', { status: 503 });
        }
        return request.call(this, input, options);
      };
    })()`);
    const checkPendingView = async label => {
      await ready('roomGate.held');
      const frames = await evaluate(`(async () => {
        const frames = [];
        for (let i = 0; i < 12; i++) {
          await new Promise(resolve => requestAnimationFrame(resolve));
          const { mode, current, bounds, animation, hud } = __dafeiyu;
          frames.push({ mode, current, cell: bounds.cell, actors: animation.whales.length + animation.lunas.length,
            gameHud: hud.some(node => node.visible && node.id === 'tool-pause') });
        }
        return frames;
      })()`);
      writeFileSync(resolve(output, label + '-frames.json'), JSON.stringify(frames, null, 2));
      const pixels = artPixels(await screenshot(label));
      await evaluate('roomGate.release()');
      assert.ok(frames.every(frame => frame.mode === 'home' && frame.cell === 0 && frame.actors === 0 && !frame.gameHud),
        'no editor board or game HUD may appear before the destination is ready');
      assert.deepEqual(pixels, home, 'the displayed background remains the home artwork while the level is loading');
    };
    for (const fail of [false, true]) {
      await evaluate(`roomGate.held = false; roomGate.fail = ${fail}`);
      await click('继续游戏'); await click('存档 1 · 珊瑚湾');
      await checkPendingView(fail ? 'failed-load' : 'slow-load');
      if (fail) {
        await ready('__dafeiyu.mode === "home" && __dafeiyu.message === "关卡读取失败"');
        assert.equal(await evaluate('__dafeiyu.bounds.cell'), 0);
      } else {
        await ready('__dafeiyu.mode === "play" && __dafeiyu.current === "first-dive" && __dafeiyu.bounds.cell > 0');
        assert.equal(await evaluate('__dafeiyu.state.turn'), 1);
        await screenshot('restored-game');
        await click('tool-pause'); await click('返回首页');
      }
      checks.push(fail ? 'failed loads keep the home view and original saved board' : 'slow resume switches directly from home to the saved game');
    }
    await evaluate('roomGate.active = false');
    await click('继续游戏'); await click('存档 1 · 珊瑚湾');
    await ready('__dafeiyu.mode === "play" && __dafeiyu.current === "first-dive" && __dafeiyu.state.turn === 1');
    await click('tool-pause'); await click('返回首页');
    await click('编辑器');
    await ready('__dafeiyu.mode === "editor" && __dafeiyu.editing === "room-1" && __dafeiyu.bounds.cell > 0');
    assert.ok(await evaluate('__dafeiyu.editor.rooms[1].tiles.some(tile => tile.name === "box" && tile.x === 4 && tile.y === 4)'));
    await click('editor-run');
    await ready('__dafeiyu.mode === "test" && __dafeiyu.current === "room-1"');
    checks.push('retry restores the game and editor changes remain available for playtest');
    await click('tool-pause'); await click('退出试玩'); await click('editor-home');
    await evaluate('roomGate.active = true; roomGate.held = false; roomGate.fail = false; roomGate.path = "/levels/coral-bay.l"');
    await click('新游戏'); await click('存档 2 · 空存档');
    await checkPendingView('new-game');
    await ready('__dafeiyu.mode === "play" && __dafeiyu.current === "coral-bay" && __dafeiyu.slot === 2 && __dafeiyu.bounds.cell > 0');
    checks.push('a new game also replaces the editor view only after its map is ready');
    const payload = JSON.stringify({ status: 'passed', checks });
    await evaluate(`(() => { const node = document.createElement('pre'); node.id = 'result'; node.hidden = true;
      node.dataset.status = 'passed'; node.textContent = ${JSON.stringify(payload)}; document.body.append(node); })()`);
  },
});
assert.equal(result.status, 'passed');
assert.equal(result.browserDiagnostics.unclassifiedFailureCount, 0);
delete result.visualCapture.pngBase64;
writeFileSync(resolve(output, 'result.json'), JSON.stringify(result, null, 2));
console.log(result.checks);
