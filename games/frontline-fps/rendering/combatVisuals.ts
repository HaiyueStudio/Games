import type { Blast, Fighter, WeaponId } from '../rules/model';
import type { Vec3 } from '../maps/maps';

/** Barrel centres measured in the vendored GLBs' model coordinates (-Z is forward). */
export const MUZZLES:Record<WeaponId,[number,number,number]>={
  rifle:[0,.07955,-.37],pistol:[0,.01318,-.2601],sniper:[-.045,.03,0],
};

export function collapsePose(p:Pick<Fighter,'alive'|'respawn'|'id'>&{crouch?:boolean}){
  const age=p.alive?0:Math.max(0,3-p.respawn),t=Math.min(1,age/.65),fall=t*t*(3-2*t);
  const hip=p.alive?.82:p.crouch?.42:.82;
  return {age,fall,hip:hip+(.26-hip)*fall,pitch:fall*Math.PI/2,roll:Math.sin(fall*Math.PI)*.16*(p.id%2?1:-1)};
}

/** Symmetric edges and equal arm lengths around the exact viewport centre. */
export function crosshairRects(w:number,h:number){
  const cx=w/2,cy=h/2,gap=5,length=7,thickness=2;
  return [
    {x:cx-thickness/2,y:cy-gap-length,width:thickness,height:length},
    {x:cx-thickness/2,y:cy+gap,width:thickness,height:length},
    {x:cx-gap-length,y:cy-thickness/2,width:length,height:thickness},
    {x:cx+gap,y:cy-thickness/2,width:length,height:thickness},
  ];
}

/** A fast shoulder kick followed by a smooth return, in seconds since the shot. */
export function sniperRecoil(age:number){
  const t=Math.max(0,(age-.035)/.425),kick=age<0||age>=.46?0:age<.035?.75+.25*age/.035:(1-t)**2;
  return {pitch:kick*.085,back:kick*.19,barrel:kick*.24,roll:kick*.035};
}

export function explosionShake(blasts:Blast[],listener:Vec3,time:number){
  let strength=0;
  for(const b of blasts){const distance=Math.hypot(b.pos.x-listener.x,b.pos.y-listener.y,b.pos.z-listener.z);strength+=Math.max(0,1-b.age/.5)**2*Math.max(0,1-distance/14);}
  strength=Math.min(1,strength);
  return {pitch:Math.sin(time*71)*strength*.018,yaw:Math.sin(time*53)*strength*.012,roll:Math.sin(time*43)*strength*.009,height:Math.sin(time*83)*strength*.035,strength};
}

/** Screen-space optic geometry: keep the aperture round at every aspect ratio. */
export function scopeGeometry(w:number,h:number){
  const cx=w/2,cy=h/2,r=Math.min(w,h)*.45,unit=Math.max(.7,Math.min(w/1000,h/680));
  const lens={x:cx-r,y:cy-r,width:r*2,height:r*2};
  const surround=[{x:0,y:0,width:cx-r,height:h},{x:cx+r,y:0,width:w-cx-r,height:h},
    {x:cx-r,y:0,width:r*2,height:cy-r},{x:cx-r,y:cy+r,width:r*2,height:h-cy-r}];
  const fine=unit*1.2,reticle=[{x:cx-r*.96,y:cy-fine/2,width:r*1.92,height:fine},{x:cx-fine/2,y:cy-r*.96,width:fine,height:r*1.92}];
  for(const sign of [-1,1]){
    for(let i=1;i<=5;i++){
      const offset=sign*i*r*.12,length=(i%2?6:10)*unit;
      reticle.push({x:cx+offset-fine/2,y:cy-length/2,width:fine,height:length},
        {x:cx-length/2,y:cy+offset-fine/2,width:length,height:fine});
    }
    const start=sign<0?-.96:.72;
    reticle.push({x:cx+r*start,y:cy-unit*2,width:r*.24,height:unit*4},
      {x:cx-unit*2,y:cy+r*start,width:unit*4,height:r*.24});
  }
  return {lens,surround,reticle};
}
