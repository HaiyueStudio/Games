import { CartesianTransform3D, Entity, Mesh3D, PbrMaterial, createBox3D, createSphere3D } from '@haiyue/engine';
import { createCylinder3D } from '@haiyue/engine/geometry';
import { PointLight } from '@haiyue/engine/lighting';
import type { ArenaMap } from '../maps/maps';

const outpostGeometry={cube:createBox3D(),rock:createSphere3D({radius:.5,widthSegments:5,heightSegments:3}),cylinder:createCylinder3D({radiusTop:1,radiusBottom:1,height:1,radialSegments:16})};
const outpostMaterials=new Map<string,PbrMaterial>();
/** Original military outpost, rocky basin, floodlights and reactor composition. */
export function buildOutpostScenery(root:Entity,map:ArenaMap):void {
  const {cube,rock,cylinder}=outpostGeometry,materials=outpostMaterials;
  const material=(hex:string,glow=false)=>{const key=hex+glow;let m=materials.get(key);if(!m){const c=[1,3,5].map(i=>parseInt(hex.slice(i,i+2),16)/255);m=new PbrMaterial({baseColor:[c[0]!,c[1]!,c[2]!,1],roughness:glow?.4:.95,...(glow?{emissiveFactor:[c[0]!*3,c[1]!*3,c[2]!*3] as [number,number,number]}:{})});materials.set(key,m);}return m;};
  const add=(name:string,pos:[number,number,number],size:[number,number,number],hex:string,geometry=cube,glow=false,rotation=0)=>{const e=new Entity(name).addComponent(new CartesianTransform3D().setPosition(...pos).setScale(...size).setRotation(0,rotation,0)).addComponent(new Mesh3D(geometry,material(hex,glow)));root.addChild(e);return e;};
  add('Canyon ochre ground',[0,-.25,0],[map.width,.5,map.depth],'#73513b');
  for(const [i,b] of map.blocks.entries()){
    if(b.kind==='core')continue;
    const stone=b.kind==='rock'||b.h>=7,tint=stone?['#5c3c32','#805039','#a56b47'][i%3]!:b.kind==='crate'?'#45605b':b.kind==='stair'?'#8b8a77':'#56605b';
    add(stone?'Canyon rock':b.kind,[b.x,b.y,b.z],[b.w,b.h,b.d],tint,stone?rock:cube);
    if(b.kind==='wall'&&b.h<2){add('Barricade hazard stripe',[b.x,b.y+b.h/2+.025,b.z],[b.w,.05,b.d],'#d6a955');for(let x=-b.w/2+.6;x<b.w/2;x+=1.4)add('Barricade reinforcement',[b.x+x,b.y,b.z],[.12,b.h+.1,b.d+.04],'#2e3839');}
    if(b.kind==='stair')add('Stair tread',[b.x,b.y+b.h/2+.01,b.z+.22],[b.w,.02,.1],'#d1b98c');
    if(b.kind==='platform')for(const side of [-1,1])add('Platform safety marking',[b.x+side*(b.w/2-.18),b.y+b.h/2+.02,b.z],[.12,.025,b.d],'#cdb25b');
  }
  for(let i=0;i<26;i++){
    const angle=i/26*Math.PI*2,x=Math.sin(angle)*49,z=Math.cos(angle)*52,h=8+(i*7%11);
    add('Distant canyon spire',[x,h/2-1,z],[10+i%4,h,9+i%5],['#634136','#8a503a','#754237'][i%3]!,rock,false,i*.7);
  }
  // Perimeter floodlights and service cables make the objective readable at dusk.
  for(const x of [-22,22])for(const z of [1,25]){
    add('Floodlight mast',[x,3.5,z],[.16,7,.16],'#333e3e');add('Floodlight head',[x,6.8,z],[1.4,.35,.5],'#c7ded2',cube,true);
    root.addChild(new Entity('Outpost floodlight').addComponent(new CartesianTransform3D().setPosition(x,5,z)).addComponent(new PointLight({color:[.55,.76,1],intensity:12,range:13})));
  }
  add('Reactor plinth',[0,.25,21],[4.2,.5,4.2],'#2d4145');add('Reactor containment',[0,1.7,21],[.9,2.6,.9],'#65ebcb',cylinder,true);
  for(const x of [-1.6,1.6])for(const z of [-1.6,1.6])add('Reactor cage',[x,1.6,21+z],[.22,3.2,.22],'#35474c');
  for(const y of [.65,2.8])add('Reactor ring',[0,y,21],[1.7,.18,1.7],'#3a565c',cylinder);
  root.addChild(new Entity('Reactor light').addComponent(new CartesianTransform3D().setPosition(0,2,21)).addComponent(new PointLight({color:[.18,1,.73],intensity:18,range:9})));
  for(const x of [-7,7]){add('Supply beacon',[x,1.12,21],[1.3,.1,.8],'#6ae6bd',cube,true);add('Supply landing stencil',[x,.02,18.8],[2.8,.025,1.4],'#719f85');}
  for(let z=-35;z<30;z+=3)add('Service track',[0,.008,z],[.14,.015,1.2],'#98704c');
}
