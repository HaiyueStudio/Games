import type { Fighter, Match } from './model';
import type { ArenaMap, Block, Vec3 } from '../maps/maps';
export const STEP = 1 / 60, RADIUS = .32, HEIGHT = 1.75, STEP_HEIGHT = .28;
export function random(m:Match):number { m.seed = (Math.imul(m.seed,1664525)+1013904223)>>>0; return m.seed/4294967296; }
export function direction(yaw:number,pitch:number):Vec3 { const c=Math.cos(pitch);return {x:-Math.sin(yaw)*c,y:Math.sin(pitch),z:-Math.cos(yaw)*c}; }
export function eye(p:Fighter):Vec3 { return {x:p.pos.x,y:p.pos.y+(p.crouch?1.05:1.57),z:p.pos.z}; }
export function inside(pos:Vec3,b:Block,r=0):boolean { return Math.abs(pos.x-b.x)<b.w/2+r && Math.abs(pos.z-b.z)<b.d/2+r; }
export function obstructed(map:ArenaMap,pos:Vec3,r=RADIUS,height=HEIGHT):boolean {
  return Math.abs(pos.x)>map.width/2-r-.6 || Math.abs(pos.z)>map.depth/2-r-.6 || map.blocks.some(b=>b.solid && b.y-b.h/2<pos.y+height-.01 && b.y+b.h/2>pos.y+.035 && inside(pos,b,r));
}
/** Highest supporting top below the feet; also used for ledge landings and grounded jumps. */
export function groundHeight(map:ArenaMap,pos:Vec3,ceiling=pos.y+.06,r=RADIUS*.6):number {
  let floor=0;for(const b of map.blocks)if(b.solid&&inside(pos,b,r)&&b.y+b.h/2<=ceiling)floor=Math.max(floor,b.y+b.h/2);return floor;
}
export function grounded(map:ArenaMap,p:Pick<Fighter,'pos'|'vy'>):boolean {
  return p.vy<=0&&Math.abs(p.pos.y-groundHeight(map,p.pos))<.06;
}
/** Slab intersection, in world metres. Shared by hitscan, cover visibility and grenades. */
export function rayBox(origin:Vec3,dir:Vec3,b:Block,limit=Infinity,padding=0):number|null {
  let near=0,far=limit;
  for(const [axis,size] of [['x','w'],['y','h'],['z','d']] as const) {
    const lo=b[axis]-b[size]/2-padding,hi=b[axis]+b[size]/2+padding,d=dir[axis],o=origin[axis];
    if(Math.abs(d)<1e-8){if(o<lo||o>hi)return null;continue;}
    const a=(lo-o)/d,c=(hi-o)/d;near=Math.max(near,Math.min(a,c));far=Math.min(far,Math.max(a,c));if(near>far)return null;
  }
  return near>=0&&near<=limit?near:null;
}
export function coverDistance(map:ArenaMap,origin:Vec3,dir:Vec3,limit:number):number {
  let distance=limit;for(const b of map.blocks)if(b.solid){const t=rayBox(origin,dir,b,distance);if(t!==null)distance=t;}return distance;
}
export function visible(map:ArenaMap,from:Vec3,to:Vec3):boolean {
  const d=Math.hypot(to.x-from.x,to.y-from.y,to.z-from.z);if(d<.001)return true;
  return coverDistance(map,from,{x:(to.x-from.x)/d,y:(to.y-from.y)/d,z:(to.z-from.z)/d},d)>=d-.05;
}
