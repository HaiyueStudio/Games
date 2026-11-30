// Asset-specific preparation of Quaternius Ultimate Modular Men / SWAT (CC0).
// node scripts/prepare-frontline-character.mjs <downloaded Swat.glb>
import {readFileSync,writeFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {resolve} from 'node:path';
const source=readFileSync(process.argv[2]);
if(createHash('sha1').update(`blob ${source.length}\0`).update(source).digest('hex')!=='ac1ea33eb1f12541acba6821bc8b266c9c5cb315')throw Error('SWAT source differs from the recorded public Git blob.');
const length=source.readUInt32LE(12),g=JSON.parse(source.toString('utf8',20,20+length)),binStart=28+length;
const chunks=[source.subarray(binStart,binStart+g.buffers[0].byteLength)];let byteLength=chunks[0].length;
const add=(a,b)=>a.map((n,i)=>n+b[i]),sub=(a,b)=>a.map((n,i)=>n-b[i]),mul=(v,s)=>v.map(n=>n*s),dot=(a,b)=>a.reduce((n,x,i)=>n+x*b[i],0),cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]],norm=v=>mul(v,1/Math.max(1e-12,Math.hypot(...v)));
const product=(a,b)=>[a[3]*b[0]+a[0]*b[3]+a[1]*b[2]-a[2]*b[1],a[3]*b[1]-a[0]*b[2]+a[1]*b[3]+a[2]*b[0],a[3]*b[2]+a[0]*b[1]-a[1]*b[0]+a[2]*b[3],a[3]*b[3]-a[0]*b[0]-a[1]*b[1]-a[2]*b[2]],inverse=q=>[-q[0],-q[1],-q[2],q[3]],rotate=(q,v)=>add(v,add(mul(cross(q,v),2*q[3]),mul(cross(q,cross(q,v)),2))),axis=(v,a)=>[...mul(norm(v),Math.sin(a/2)),Math.cos(a/2)],between=(a,b)=>{a=norm(a);b=norm(b);const d=dot(a,b);return d<-.999999?axis(Math.abs(a[0])<.9?cross(a,[1,0,0]):cross(a,[0,1,0]),Math.PI):norm([...cross(a,b),1+d]);};
const parents=new Map();g.nodes.forEach((n,i)=>n.children?.forEach(c=>parents.set(c,i)));
const named=name=>{const i=g.nodes.findIndex(n=>n.name===name);if(i<0)throw Error(`Missing SWAT bone ${name}`);return i;};
function worlds(){const cache=new Map();const visit=i=>{if(cache.has(i))return cache.get(i);const n=g.nodes[i],p=parents.has(i)?visit(parents.get(i)):{pos:[0,0,0],rot:[0,0,0,1],scale:[1,1,1]},s=n.scale??[1,1,1],t=n.translation??[0,0,0];const w={pos:add(p.pos,rotate(p.rot,t.map((v,j)=>v*p.scale[j]))),rot:norm(product(p.rot,n.rotation??[0,0,0,1])),scale:s.map((v,j)=>v*p.scale[j])};cache.set(i,w);return w;};g.nodes.forEach((_,i)=>visit(i));return cache;}
// FBX2glTF's centimetre conversion is retained; its measured world height is normalized once.
const scale=1.75/(.0185244977474213*100-(-.0000139748399305972*100));
g.nodes[0].rotation=[0,1,0,0];g.nodes[0].scale=[scale,scale,scale];g.nodes[0].translation=[0,.00139748399305972*scale,0];
function pointBone(id,child,direction){const w=worlds(),node=g.nodes[id],q=product(between(sub(w.get(child).pos,w.get(id).pos),direction),w.get(id).rot),parent=parents.get(id);node.rotation=norm(product(parent===undefined?[0,0,0,1]:inverse(w.get(parent).rot),q));}
function arm(side,target){
  const upper=named(`UpperArm.${side}`),lower=named(`LowerArm.${side}`),hand=named(`Hand.${side}`),w=worlds(),a=w.get(upper).pos,b=w.get(lower).pos,c=w.get(hand).pos,l1=Math.hypot(...sub(b,a)),l2=Math.hypot(...sub(c,b)),direction=norm(sub(target,a)),distance=Math.min(l1+l2-.002,Math.hypot(...sub(target,a))),along=(l1*l1-l2*l2+distance*distance)/(2*distance),pole=[side==='R'?.7:-.7,-.45,.2],perpendicular=norm(sub(pole,mul(direction,dot(pole,direction)))),elbow=add(a,add(mul(direction,along),mul(perpendicular,Math.sqrt(Math.max(0,l1*l1-along*along)))));
  pointBone(upper,lower,sub(elbow,a));const after=worlds();pointBone(lower,hand,sub(add(a,mul(direction,distance)),after.get(lower).pos));
  const finger=g.nodes[hand].children?.find(i=>g.nodes[i].name.startsWith('Middle'));if(finger!==undefined)pointBone(hand,finger,[0,0,-1]);
}
arm('R',[.13,1.26,-.24]);arm('L',[-.12,1.28,-.40]);
const uniform=g.materials.findIndex(m=>m.name==='Swat'),variants=['Alpha','Bravo'];
g.extensionsUsed=[...new Set([...(g.extensionsUsed??[]),'KHR_materials_variants'])];g.extensions={...g.extensions,KHR_materials_variants:{variants:variants.map(name=>({name}))}};
const colors=[[.055,.115,.18,1],[.21,.145,.075,1]],materialIds=colors.map((color,i)=>{const id=g.materials.length;g.materials.push({...g.materials[uniform],name:`${variants[i]} uniform`,pbrMetallicRoughness:{...g.materials[uniform].pbrMetallicRoughness,baseColorFactor:color}});return id;});
for(const mesh of g.meshes)for(const p of mesh.primitives)if(p.material===uniform)p.extensions={...p.extensions,KHR_materials_variants:{mappings:materialIds.map((material,i)=>({material,variants:[i]}))}};
const rest=g.nodes.map(n=>({rotation:[...(n.rotation??[0,0,0,1])],translation:[...(n.translation??[0,0,0])]})),restWorld=worlds(),hips=named('Hips'),joints=[...new Set(g.skins.flatMap(s=>s.joints))];
function rotated(id,angle){return norm(product(rest[id].rotation,axis(rotate(inverse(restWorld.get(id).rot),[1,0,0]),angle)));}
function buffer(values,type,width){
  const padding=(4-byteLength%4)%4;if(padding){chunks.push(Buffer.alloc(padding));byteLength+=padding;}
  const bytes=Buffer.alloc(values.length*width*4);values.flat().forEach((v,i)=>bytes.writeFloatLE(v,i*4));
  const view=g.bufferViews.length;g.bufferViews.push({buffer:0,byteOffset:byteLength,byteLength:bytes.length});chunks.push(bytes);byteLength+=bytes.length;
  const index=g.accessors.length;g.accessors.push({bufferView:view,componentType:5126,count:values.length,type,...(type==='SCALAR'?{min:[values[0][0]],max:[values.at(-1)[0]]}:{})});return index;
}
g.animations=[];
for(const [name,moving,crouch] of [['Idle',false,false],['Walk',true,false],['Crouch',false,true],['CrouchWalk',true,true]]){
  const frames=moving?24:1,duration=moving?.8:1,times=Array.from({length:frames+1},(_,i)=>[i/frames*duration]),input=buffer(times,'SCALAR',1),animation={name,samplers:[],channels:[]},rotations=new Map(joints.map(id=>[id,[]])),translations=[];
  for(let frame=0;frame<=frames;frame++){
    const phase=frame/frames*Math.PI*2,poses=new Map(joints.map(id=>[id,rest[id].rotation]));
    for(const side of ['L','R']){
      const stride=Math.sin(phase+(side==='L'?0:Math.PI)),upper=(crouch?1.35:0)+(moving?stride*(crouch?.12:.42):0),lower=(crouch?-2.45:0)-(moving?Math.max(0,-stride)*(crouch?.13:.65):0);
      poses.set(named(`UpperLeg.${side}`),rotated(named(`UpperLeg.${side}`),upper));poses.set(named(`LowerLeg.${side}`),rotated(named(`LowerLeg.${side}`),lower));poses.set(named(`Foot.${side}`),rotated(named(`Foot.${side}`),-upper-lower));
    }
    for(const id of joints)rotations.get(id).push(poses.get(id));
    const offset=[0,(crouch?-.49:0)+(moving?.015*(1-Math.cos(phase*2)):0),0],parent=restWorld.get(parents.get(hips)),local=rotate(inverse(parent.rot),offset).map((v,i)=>v/parent.scale[i]);translations.push(add(rest[hips].translation,local));
  }
  const channel=(node,path,values,type,width)=>{const output=buffer(values,type,width),sampler=animation.samplers.length;animation.samplers.push({input,output,interpolation:'LINEAR'});animation.channels.push({sampler,target:{node,path}});};
  for(const [id,values] of rotations)channel(id,'rotation',values,'VEC4',4);channel(hips,'translation',translations,'VEC3',3);g.animations.push(animation);
}
g.buffers[0].byteLength=byteLength;g.asset.generator+='; Haiyue SWAT holding, locomotion and crouch clips';
let json=Buffer.from(JSON.stringify(g));json=Buffer.concat([json,Buffer.alloc((4-json.length%4)%4,32)]);let binary=Buffer.concat(chunks);binary=Buffer.concat([binary,Buffer.alloc((4-binary.length%4)%4)]);
const header=Buffer.alloc(20);header.writeUInt32LE(0x46546c67,0);header.writeUInt32LE(2,4);header.writeUInt32LE(28+json.length+binary.length,8);header.writeUInt32LE(json.length,12);header.writeUInt32LE(0x4e4f534a,16);const bh=Buffer.alloc(8);bh.writeUInt32LE(binary.length);bh.writeUInt32LE(0x004e4942,4);
const output=resolve(import.meta.dirname,'../games/frontline-fps/assets/models/soldier.glb');writeFileSync(output,Buffer.concat([header,json,bh,binary]));
console.log(`Prepared CC0 SWAT: ${joints.length} joints, four independent stance/locomotion clips, 1.75 m standing height.`);
