import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { resolve, dirname, relative, isAbsolute } from 'node:path';
import { convertWallpaper } from './wallpaper-engine/convert.mjs';
import { decodeAuthoringImage } from './wallpaper-engine/decode-image.mjs';

const args = process.argv.slice(2), option = name => args[args.indexOf(name) + 1];
if (!args.includes('--source') || !args.includes('--assets') || !args.includes('--output')) throw new Error('Usage: node scripts/convert-wallpaper-hya.mjs --source <wallpaper-folder> --assets <Wallpaper Engine/assets> --output <new-file.hya> [--motion-profile <profile.json>] [--strict]');
const source = resolve(option('--source')), assets = resolve(option('--assets')), output = resolve(option('--output'));
const safeAsset = path => { const full = resolve(assets, path), rel = relative(assets, full); if (isAbsolute(rel) || rel.startsWith('..')) throw new Error('Unsafe asset reference'); return readFileSync(full); };
if (relative(source, output) === '' || (!relative(source, output).startsWith('..') && !isAbsolute(relative(source, output)))) throw new Error('Keep converted output outside the source wallpaper folder');
const project = JSON.parse(readFileSync(resolve(source, 'project.json'), 'utf8'));
if (project.type !== 'scene') throw new Error('This converter accepts scene wallpapers');
const options = { strict: args.includes('--strict'), ...(args.includes('--motion-profile') ? { motionProfile: JSON.parse(readFileSync(resolve(option('--motion-profile')), 'utf8')), decodeImage: decodeAuthoringImage } : {}) };
const result = convertWallpaper(readFileSync(resolve(source, 'scene.pkg')), project, safeAsset, options);
mkdirSync(dirname(output), { recursive: true }); writeFileSync(output, result.bytes); writeFileSync(output + '.report.json', JSON.stringify(result.report, null, 2) + '\n');
console.log(JSON.stringify({ output, bytes: result.bytes.length, converted: result.report.converted.length, omittedEffects: result.report.omitted.length, reconstructionDifferences: result.report.differences?.length ?? 0, fidelity: result.report.fidelity }, null, 2));
