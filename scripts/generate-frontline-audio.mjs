import {createHash} from 'node:crypto';
import {mkdirSync,writeFileSync,readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {COMBAT_CUES,CUE_SECONDS,synthesizeCue} from '../games/frontline-fps/audio/cues.ts';

const root=resolve(import.meta.dirname,'..'),output=resolve(root,'games/frontline-fps/assets/audio'),sampleRate=44100;
mkdirSync(output,{recursive:true});
const sha256=bytes=>createHash('sha256').update(bytes).digest('hex'),files=[];
for(const cue of COMBAT_CUES){
  const samples=synthesizeCue(cue,sampleRate),wav=Buffer.alloc(44+samples.length*2);
  wav.write('RIFF');wav.writeUInt32LE(wav.length-8,4);wav.write('WAVEfmt ',8);wav.writeUInt32LE(16,16);wav.writeUInt16LE(1,20);wav.writeUInt16LE(1,22);
  wav.writeUInt32LE(sampleRate,24);wav.writeUInt32LE(sampleRate*2,28);wav.writeUInt16LE(2,32);wav.writeUInt16LE(16,34);wav.write('data',36);wav.writeUInt32LE(samples.length*2,40);
  for(let i=0;i<samples.length;i++)wav.writeInt16LE(Math.round(samples[i]*32767),44+i*2);
  writeFileSync(resolve(output,`${cue}.wav`),wav);files.push({path:`${cue}.wav`,bytes:wav.length,sha256:sha256(wav),duration:CUE_SECONDS[cue],sampleRate,channels:1,bitsPerSample:16});
}
const sources=['scripts/generate-frontline-audio.mjs','games/frontline-fps/audio/cues.ts'];
writeFileSync(resolve(output,'provenance.json'),JSON.stringify({schemaVersion:1,license:'MIT',source:'Original deterministic DSP synthesis; no external recordings or samples.',generator:'node --experimental-strip-types scripts/generate-frontline-audio.mjs',sourceFingerprints:Object.fromEntries(sources.map(f=>[f,sha256(readFileSync(resolve(root,f)))])),files},null,2)+'\n');
console.log(`Generated ${files.length} original mono PCM sound effects in ${output}`);
