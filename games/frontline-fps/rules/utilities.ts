import type { Fighter, Match } from './model';
import type { Vec3 } from '../maps/maps';

export const GRENADE_TYPES = {
  he: { title:'手雷', key:'4', fuse:1.8, inventory:'grenades' },
  flash: { title:'闪光弹', key:'5', fuse:1.45, inventory:'flashbangs' },
  smoke: { title:'烟雾弹', key:'6', fuse:1.8, inventory:'smokeGrenades' },
} as const;
export type GrenadeKind = keyof typeof GRENADE_TYPES;
export const GRENADE_ORDER = ['he','flash','smoke'] as const;
export type SmokeCloud = { id:number; pos:Vec3; age:number };
export const SMOKE_SECONDS = 18, MAX_SMOKES = 12, MAX_GRENADES = 32;
const clamp = (n:number,a=0,b=1)=>Math.max(a,Math.min(b,n));
export const grenadeCount = (p:Fighter,kind:GrenadeKind)=>p[GRENADE_TYPES[kind].inventory];
export const smokeRadius = (cloud:SmokeCloud)=>4.5*clamp(cloud.age/1.2,.04,1);
export const smokeOpacity = (cloud:SmokeCloud)=>clamp(cloud.age/.65)*clamp((SMOKE_SECONDS-cloud.age)/2);

/** Integrate the actual length inside growing ellipsoids, including observers inside smoke. */
export function smokeObscuration(m:Pick<Match,'smokes'>,from:Vec3,to:Vec3):number {
  const dx=to.x-from.x,dy=to.y-from.y,dz=to.z-from.z,distance=Math.hypot(dx,dy,dz);
  if(distance<1e-6)return 0;
  let density=0;
  for(const cloud of m.smokes){
    const r=smokeRadius(cloud),h=r*.65,ox=(from.x-cloud.pos.x)/r,oy=(from.y-cloud.pos.y-1.25)/h,oz=(from.z-cloud.pos.z)/r;
    const vx=dx/r,vy=dy/h,vz=dz/r,a=vx*vx+vy*vy+vz*vz,b=2*(ox*vx+oy*vy+oz*vz),c=ox*ox+oy*oy+oz*oz-1,disc=b*b-4*a*c;
    if(disc<=0)continue;
    const entry=clamp((-b-Math.sqrt(disc))/(2*a)),exit=clamp((-b+Math.sqrt(disc))/(2*a));
    density+=Math.max(0,exit-entry)*distance*1.7*smokeOpacity(cloud);
  }
  return 1-Math.exp(-density);
}

/** Walls are checked by the simulation before applying this distance/facing exposure. */
export function flashExposure(p:Fighter,source:Vec3):number {
  const eyeY=p.pos.y+(p.crouch?1.05:1.57),dx=source.x-p.pos.x,dy=source.y-eyeY,dz=source.z-p.pos.z,distance=Math.hypot(dx,dy,dz);
  if(distance>=24)return 0;
  const facing=distance<.01?1:(-Math.sin(p.yaw)*Math.cos(p.pitch)*dx+Math.sin(p.pitch)*dy-Math.cos(p.yaw)*Math.cos(p.pitch)*dz)/distance;
  return clamp((24-distance)/18)*(.16+.84*clamp((facing+.15)/.85));
}
export const flashOpacity = (p:Pick<Fighter,'flash'|'flashStrength'>)=>clamp(Math.min(p.flashStrength,p.flash/2));
