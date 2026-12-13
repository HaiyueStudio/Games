import { readFileSync, appendFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';

/** A frozen public source identity; neither a moving branch nor a local workspace alias is admissible. */
export function parseEngineCandidate(value) {
  if (!value || typeof value !== 'object' || value.schemaVersion !== 1 || value.repository !== 'HaiyueStudio/Engine'
    || typeof value.commit !== 'string' || !/^[a-f0-9]{40}$/i.test(value.commit)
    || Object.keys(value).some(key => !['schemaVersion', 'repository', 'commit'].includes(key))) throw new Error('Invalid reviewed Engine candidate identity');
  return Object.freeze({ schemaVersion: 1, repository: value.repository, commit: value.commit.toLowerCase() });
}

export function assertHyaCapabilities(spec, animation) {
  if (spec.HYA_IMAGE_EFFECTS_EXTENSION_ID !== 'org.haiyue.image-effects@1'
    || spec.HYA_PARTICLE_DYNAMICS_EXTENSION_ID !== 'org.haiyue.particle-dynamics@1'
    || typeof animation.HyaImageEffectsSystem !== 'function') throw new Error('Installed Engine candidate lacks required HYA capabilities');
}

async function main() {
  const root = resolve(import.meta.dirname, '..'), config = parseEngineCandidate(JSON.parse(readFileSync(resolve(root, 'config/engine-candidate.json'), 'utf8')));
  const operation = process.argv[2];
  if (operation === 'select') {
    const output = process.env.GITHUB_OUTPUT;
    if (!output) throw new Error('Candidate selection requires GITHUB_OUTPUT');
    appendFileSync(output, `repository=${config.repository}\ncommit=${config.commit}\n`);
    console.log(`Engine public candidate: ${config.repository}@${config.commit}`); return;
  }
  if (operation !== 'verify') throw new Error('Usage: node scripts/engine-candidate.mjs select|verify');
  const source = resolve(root, '../Engine');
  const git = args => execFileSync('git', ['-c', 'safe.directory=' + source.replaceAll('\\', '/'), ...args], { cwd: source, encoding: 'utf8' }).trim();
  if (git(['rev-parse', 'HEAD']) !== config.commit || git(['status', '--porcelain', '--untracked-files=no'])) throw new Error('Engine checkout must be clean and match the reviewed candidate SHA');
  const versions = {};
  for (const workspace of ['engine', 'animation-spec', 'extensions']) {
    const expected = JSON.parse(readFileSync(resolve(source, workspace, 'package.json'), 'utf8'));
    const installed = JSON.parse(readFileSync(resolve(root, 'node_modules', expected.name, 'package.json'), 'utf8'));
    if (installed.version !== expected.version || installed.name !== expected.name) throw new Error('Installed candidate package identity differs: ' + expected.name);
    versions[expected.name] = installed.version;
  }
  assertHyaCapabilities(await import('@haiyue/animation-spec'), await import('@haiyue/extensions/animation'));
  const output = resolve(root, 'artifacts/runtime-candidate.json'); mkdirSync(resolve(output, '..'), { recursive: true });
  writeFileSync(output, JSON.stringify({ ...config, versions }, null, 2) + '\n');
  console.log(`Verified Engine candidate ${config.commit}: ${JSON.stringify(versions)}`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
