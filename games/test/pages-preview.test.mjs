import assert from 'node:assert/strict';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const repositoryRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = (...parts) => readFileSync(join(repositoryRoot, ...parts), 'utf8');

test('Pages lobby is driven by the game manifest', () => {
  const manifest = JSON.parse(read('games', 'manifest.json'));
  const app = read('site', 'app.js');

  assert.ok(manifest.entries.length > 0);
  assert.match(app, /fetch\(catalogUrl\)/);
  assert.match(app, /gameUrl\(game, paths\.gamesRoot\)/);
  for (const path of ['index.html', 'site/index.html', 'simulator/index.html']) {
    const html = read(path), body = /<body>([\s\S]*?)<\/body>/.exec(html)[1];
    assert.match(body, /<canvas id="os-desktop"/);
    assert.equal(body.replace(/<canvas[\s\S]*?<\/canvas>/, '').trim(), '', `${path} has no DOM interface behind the Engine canvas`);
    assert.match(html, /name="haiyue-games-root"/);
  }

  const thumbnailPaths = new Set();
  for (const game of manifest.entries) {
    assert.ok(existsSync(join(repositoryRoot, 'games', game.id, 'index.html')), `${game.id} needs index.html`);
    assert.equal(typeof game.thumbnail, 'string', `${game.id} needs a thumbnail path`);
    assert.ok(!thumbnailPaths.has(game.thumbnail), `${game.id} needs a unique thumbnail`);
    const thumbnail = join(repositoryRoot, 'site', game.thumbnail);
    assert.ok(existsSync(thumbnail), `${game.id} thumbnail needs to exist`);
    assert.ok(statSync(thumbnail).size >= 1024, `${game.id} thumbnail needs real image content`);
    thumbnailPaths.add(game.thumbnail);
  }
});

test('Pages deployment validates games and uploads the generated site', () => {
  const packageJson = JSON.parse(read('package.json'));
  const workflow = read('.github', 'workflows', 'deploy-pages.yml');

  assert.equal(packageJson.scripts['preview:build'], 'node scripts/build-preview-site.mjs');
  assert.doesNotMatch(workflow, /repository: HaiyueStudio\/UI|ref: master/);
  assert.match(workflow, /node scripts\/engine-candidate.mjs select/);
  assert.match(workflow, /repository: \$\{\{ steps.engine.outputs.repository \}\}/);
  assert.match(workflow, /ref: \$\{\{ steps.engine.outputs.commit \}\}/);
  assert.match(workflow, /npm run pack:candidates/);
  assert.match(workflow, /npm run deps:local -- --engine-only/);
  assert.match(workflow, /node scripts\/engine-candidate.mjs verify/,
    'candidate packages must match their frozen source identity and expose required HYA capabilities');
  assert.match(workflow, /cache-dependency-path: Games\/package-lock\.json/);
  const nativeCheckout = /- name: Check out pinned native asset contract[\s\S]*?(?=\n      - name:)/.exec(workflow)?.[0];
  assert.ok(nativeCheckout, 'cross-platform asset checks require their explicit Native source');
  assert.match(nativeCheckout, /repository: HaiyueStudio\/Native/);
  assert.match(nativeCheckout, /ref: [a-f0-9]{40}\r?\n/);
  assert.match(nativeCheckout, /path: Native\r?\n/);
  assert.match(nativeCheckout, /sparse-checkout: examples\/sky-strike\/scripts\/sync-game-assets.mjs/);
  assert.match(nativeCheckout, /sparse-checkout-cone-mode: false/);
  assert.match(nativeCheckout, /persist-credentials: false/);
  assert.match(workflow, /working-directory: Games\r?\n\s+run: npm ci/);
  const uploadOffset = workflow.indexOf('actions/upload-pages-artifact@');
  const deployJobOffset = workflow.indexOf('\n  deploy:');
  const configurePagesOffset = workflow.indexOf('actions/configure-pages@');
  const deployPagesOffset = workflow.indexOf('actions/deploy-pages@');
  assert.ok(
    uploadOffset >= 0
      && deployJobOffset > uploadOffset
      && configurePagesOffset > deployJobOffset
      && deployPagesOffset > configurePagesOffset,
    'Pages should be configured inside the permission-scoped deploy job before deployment',
  );
  assert.match(
    workflow,
    /actions\/deploy-pages@cd2ce8fcbc39b97be8ca5fce6e763baed58fa128 # v5\.0\.0/,
    'the deployment action should use the verified deploy-pages v5.0.0 commit',
  );
  assert.doesNotMatch(
    workflow,
    /actions\/deploy-pages@decdde0ac072f6db7b846693aeb66d213a3b5175/,
    'the unresolved deploy-pages commit must not be restored',
  );
  assert.match(workflow, /npm run typecheck/);
  assert.match(workflow, /npm test/);
  assert.match(workflow, /npm run build\n/);
  assert.match(workflow, /npm run preview:build/);
  assert.match(workflow, /path: Games\/artifacts\/pages/);
});

test('development runtime selection rejects moving refs, foreign repositories and missing HYA exports', async () => {
  const { parseEngineCandidate, assertHyaCapabilities } = await import('../../scripts/engine-candidate.mjs');
  const candidate = JSON.parse(read('config', 'engine-candidate.json'));
  assert.match(parseEngineCandidate(candidate).commit, /^[a-f0-9]{40}$/);
  for (const value of [{ ...candidate, commit: 'master' }, { ...candidate, repository: 'unreviewed/Engine' }, { ...candidate, extra: true }]) assert.throws(() => parseEngineCandidate(value));
  assert.throws(() => assertHyaCapabilities({}, {}), /lacks required HYA/);
  assert.doesNotThrow(() => assertHyaCapabilities({ HYA_IMAGE_EFFECTS_EXTENSION_ID: 'org.haiyue.image-effects@1', HYA_PARTICLE_DYNAMICS_EXTENSION_ID: 'org.haiyue.particle-dynamics@1' }, { HyaImageEffectsSystem() {} }));
});
