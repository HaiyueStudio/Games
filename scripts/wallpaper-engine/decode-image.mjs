import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, readFileSync, unlinkSync, rmdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

/** Windows offline converter bridge; never imported by the game or HYA runtime. */
export function decodeAuthoringImage(bytes, maxDimension) {
  if (process.platform !== 'win32') throw new Error('Cloud profile image preparation currently requires Windows System.Drawing');
  const directory = mkdtempSync(join(tmpdir(), 'hya-cloud-')), input = join(directory, 'input'), output = join(directory, 'pixels');
  try {
    writeFileSync(input, bytes);
    const { width, height } = JSON.parse(execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-File', join(import.meta.dirname, 'decode-image.ps1'), '-InputPath', input, '-OutputPath', output, '-MaxDimension', String(maxDimension)], { encoding: 'utf8', windowsHide: true, timeout: 30000 }));
    const rgba = readFileSync(output);
    for (let i = 0; i < rgba.length; i += 4) { const blue = rgba[i]; rgba[i] = rgba[i + 2]; rgba[i + 2] = blue; }
    return { width, height, rgba };
  } finally { for (const file of [input, output]) if (existsSync(file)) unlinkSync(file); rmdirSync(directory); }
}
