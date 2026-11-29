import { OwnerSafeAudioMixer } from '@haiyue/engine/audio';
import { sessionAudio } from '../../session/audio';
import { COMBAT_CUES, audibleEvent, cuePath, type CombatCue, type CombatListener } from './cues';
import type { CombatEvent } from '../rules/model';

/** Original PCM samples, distance/pan routing and a bounded Engine-owned voice pool. */
export class CombatAudio {
  private readonly mixer:OwnerSafeAudioMixer;
  private disposed=false;private active=false;private unlocking:Promise<void>|null=null;
  private ready=false;private serial=0;private error:string|null=null;
  private counts:Partial<Record<CombatCue,number>>={};
  private recent:{cue:CombatCue;actor:number;victim:number|undefined;volume:number;pan:number}[]=[];
  muted=false;
  constructor(mixer?:OwnerSafeAudioMixer){
    this.mixer=mixer??new OwnerSafeAudioMixer({contextFactory:()=>sessionAudio(new AudioContext({latencyHint:'interactive'})),maxVoicesTotal:32,maxVoicesPerOwner:12});
    this.mixer.setMasterVolume(.55);
  }
  async load(signal:AbortSignal):Promise<void>{
    try{
      await Promise.all(COMBAT_CUES.map(async cue=>{
        const response=await fetch(new URL(`./${cuePath(cue)}`,location.href),{signal});if(!response.ok)throw Error(`Missing Frontline sound: ${cue}`);
        const bytes=await response.arrayBuffer();if(this.disposed||signal.aborted)return;
        await this.mixer.decodeAndInstall(cue,bytes);
      }));
      if(!this.disposed&&!signal.aborted)this.ready=true;
    }catch(error){if(!this.disposed&&!signal.aborted){this.error=String(error);throw error;}}
  }
  async unlock():Promise<void>{
    if(this.disposed)return;this.active=true;if(this.unlocking)return this.unlocking;
    this.mixer.setMasterVolume(this.muted?0:.55);
    this.unlocking=this.mixer.unlock().catch(error=>{if(!this.disposed)throw error;}).finally(()=>{
      this.unlocking=null;if(!this.active&&!this.disposed)void this.mixer.suspend().catch(error=>this.audioError(error));
    });return this.unlocking;
  }
  toggle():void{this.muted=!this.muted;if(!this.disposed)this.mixer.setMasterVolume(this.muted?0:.55);}
  play(event:CombatEvent,listener:CombatListener):void{
    if(this.disposed||!this.active||!this.ready||this.muted||this.mixer.stats.state!=='running')return;
    const sound=audibleEvent(event,listener);if(!sound)return;
    const serial=++this.serial;
    try{
      const voice=this.mixer.play({eventId:`combat-${serial}`,bufferId:sound.cue,owner:`fighter-${event.victim??event.actor}`,channel:`${sound.cue}-${serial}`,bus:'sfx',volume:sound.volume,pan:sound.pan,priority:sound.priority,startTick:serial});
      if(!voice)return;this.counts[sound.cue]=(this.counts[sound.cue]??0)+1;
      this.recent.push({cue:sound.cue,actor:event.actor,victim:event.victim,volume:sound.volume,pan:sound.pan});if(this.recent.length>12)this.recent.shift();
    }catch(error){if(!(error instanceof RangeError&&error.message.includes('voice budget')))this.audioError(error);}
  }
  private audioError(error:unknown):void{if(!this.disposed){this.error=String(error);console.error(error);}}
  reset():void{if(!this.disposed)for(let id=0;id<10;id++)this.mixer.stop(`fighter-${id}`);}
  pause():void{
    if(this.disposed)return;this.active=false;this.reset();
    void this.mixer.suspend().then(()=>{if(this.active&&!this.disposed)void this.unlock().catch(error=>this.audioError(error));}).catch(error=>this.audioError(error));
  }
  dispose():void{if(this.disposed)return;this.disposed=true;this.active=false;this.ready=false;this.mixer.dispose();this.recent=[];}
  snapshot(){return {ready:this.ready,muted:this.muted,error:this.error,played:{...this.counts},recent:this.recent.map(s=>({...s})),...this.mixer.stats};}
}
