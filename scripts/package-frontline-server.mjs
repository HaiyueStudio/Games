import {copyFileSync,mkdirSync,readFileSync,existsSync} from 'node:fs';
import {resolve,dirname,relative} from 'node:path';
const root=resolve(import.meta.dirname,'..'),output=resolve(root,'games/frontline-fps/server/dist/public');
const entry=JSON.parse(readFileSync(resolve(root,'games/manifest.json'))).entries.find(e=>e.id==='frontline-fps');
const files=['site/game-host.js','games/frontline-fps/index.html','games/frontline-fps/bundle.js',...entry.assets.map(f=>`games/${f}`)];
if(!existsSync(resolve(root,'games/frontline-fps/server/dist/server.mjs')))throw Error('Build the Frontline server before packaging.');
for(const file of files){const source=resolve(root,file),destination=resolve(output,file);if(relative(root,source).startsWith('..')||!destination.startsWith(output))throw Error('Invalid public asset path');if(!existsSync(source))throw Error(`Missing build output: ${file}`);mkdirSync(dirname(destination),{recursive:true});copyFileSync(source,destination);}
console.log(`Packaged Frontline client: ${files.length} whitelisted files in ${output}`);
