import type { CombatEvent } from '../rules/model';
import type { Vec3 } from '../maps/maps';

export const COMBAT_CUES=['rifle','pistol','sniper','impact','hurt','explosion','reload','flashbang','smoke'] as const;
export type CombatCue=typeof COMBAT_CUES[number];
export const CUE_SECONDS:Record<CombatCue,number>={rifle:.36,pistol:.28,sniper:.85,impact:.26,hurt:.32,explosion:2.2,reload:.32,flashbang:1.8,smoke:1.2};
export const cuePath=(cue:CombatCue)=>`assets/audio/${cue}.wav`;
export type CombatListener={id:number;pos:Vec3;yaw:number};

/** Victim identity, rather than proximity, determines first-person damage feedback. */
export function audibleEvent(event:CombatEvent,listener:CombatListener){
  const own=event.actor===listener.id,dx=event.pos.x-listener.pos.x,dz=event.pos.z-listener.pos.z;
  const distance=Math.hypot(dx,event.pos.y-listener.pos.y,dz),pan=Math.max(-.9,Math.min(.9,(dx*Math.cos(listener.yaw)-dz*Math.sin(listener.yaw))/Math.max(1,Math.hypot(dx,dz))));
  const attenuate=(amount:number)=>amount/(1+distance*.11);
  if(event.kind==='hit')return event.victim===listener.id?{cue:'hurt' as const,volume:.95,pan:0,priority:10}:null;
  if(event.kind==='shot'&&distance<110)return {cue:(event.weapon==='pistol'||event.weapon==='sniper'?event.weapon:'rifle') as CombatCue,volume:own?.85:attenuate(.7),pan:own?0:pan,priority:own?8:4};
  if(event.kind==='impact'&&distance<48)return {cue:'impact' as const,volume:attenuate(.6),pan,priority:3};
  if(event.kind==='explosion'&&distance<140)return {cue:'explosion' as const,volume:1.05/(1+distance*.065),pan,priority:9};
  if(event.kind==='flashbang'&&distance<70)return {cue:'flashbang' as const,volume:attenuate(.75),pan,priority:8};
  if(event.kind==='smoke'&&distance<40)return {cue:'smoke' as const,volume:attenuate(.55),pan,priority:3};
  if(event.kind==='reload'&&(own||distance<10))return {cue:'reload' as const,volume:own?.3:attenuate(.17),pan:own?0:pan,priority:2};
  return null;
}

/** Original layered synthesis, baked to PCM by scripts/generate-frontline-audio.mjs. */
export function synthesizeCue(cue:CombatCue,sampleRate=44100):Float32Array {
  const duration=CUE_SECONDS[cue],samples=new Float32Array(Math.ceil(duration*sampleRate));
  let seed=42+COMBAT_CUES.indexOf(cue)*7919,low=0,mid=0,phase=0;
  const gun=cue==='rifle'||cue==='pistol'||cue==='sniper',heavy=cue==='sniper';
  for(let i=0;i<samples.length;i++){
    const t=i/sampleRate;seed=(Math.imul(seed,1664525)+1013904223)>>>0;const noise=seed/2147483648-1;
    low+=(noise-low)*.025;mid+=(noise-mid)*.28;const high=noise-mid;
    let value=0;
    if(gun){
      const body=heavy?82:cue==='rifle'?138:205,fall=heavy?.11:cue==='rifle'?.055:.043;
      phase+=Math.PI*2*(body+body*1.9*Math.exp(-t/.012))/sampleRate;
      const crack=high*Math.exp(-t/(heavy?.027:.012))*1.7;
      const punch=(Math.sin(phase)*.65+mid*1.9)*Math.exp(-t/fall);
      const tail=low*3.1*Math.exp(-t/(heavy?.23:.085))*(1-Math.exp(-t/.009));
      const bolt=t>.055?Math.sin((t-.055)*4100)*Math.exp(-(t-.055)/.013)*.1:0;
      value=crack+punch+tail+bolt;
      for(const delay of heavy?[.075,.143,.23]:[.045,.092])if(t>delay)value+=mid*.23*Math.exp(-(t-delay)/(heavy?.12:.04));
    }else if(cue==='impact'){
      phase+=Math.PI*2*(2450-900*Math.min(1,t/.18))/sampleRate;
      value=high*Math.exp(-t/.009)*1.4+Math.sin(phase)*Math.exp(-t/.033)*.22+mid*Math.exp(-t/.075)*.4;
    }else if(cue==='hurt'){
      phase+=Math.PI*2*(74+110*Math.exp(-t/.018))/sampleRate;
      value=Math.sin(phase)*Math.exp(-t/.06)*.9+mid*Math.exp(-t/.022)*1.1+high*Math.exp(-t/.085)*.15;
    }else if(cue==='explosion'){
      phase+=Math.PI*2*(35+100*Math.exp(-t/.035))/sampleRate;
      const attack=high*Math.exp(-t/.018)*1.65,body=(Math.sin(phase)*.7+low*4.3)*Math.exp(-t/.39);
      const rolling=mid*.65*Math.exp(-t/.3)+low*2*Math.exp(-t/.75)*(1-Math.exp(-t/.035));
      const debris=t>.09?high*.11*Math.exp(-(t-.09)/.6)*(Math.sin(t*83)*Math.sin(t*131)>.5?1:.08):0;
      value=attack+body+rolling+debris;
      for(const delay of [.13,.27,.46])if(t>delay)value+=low*.65*Math.exp(-(t-delay)/.3);
    }else if(cue==='flashbang'){
      value=high*Math.exp(-t/.012)*1.3+mid*Math.exp(-t/.035)*.8+Math.sin(t*2*Math.PI*3100)*.08*Math.exp(-t/.55)*(1-Math.exp(-t/.015));
    }else if(cue==='smoke'){
      value=high*.65*Math.exp(-t/.65)*(1-Math.exp(-t/.015))+mid*Math.exp(-t/.018)*.6;
    }else{
      for(const delay of [0,.075,.19])if(t>=delay){const age=t-delay;value+=(high*.55+Math.sin(age*5600)*.2)*Math.exp(-age/.012);}
    }
    const envelope=Math.min(1,t/.0007)*Math.min(1,(duration-t)/.025);
    samples[i]=Math.tanh(value*1.2)*envelope;
  }
  let peak=0;for(const s of samples)peak=Math.max(peak,Math.abs(s));
  for(let i=0;i<samples.length;i++)samples[i]=samples[i]!*.88/Math.max(.001,peak);
  return samples;
}
