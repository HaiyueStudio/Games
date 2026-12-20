/** Shared picture effects and transparent glass windows, with world-space edge refraction. */
export const WALLPAPER_SHADER = /* wgsl */`
struct Params { clock:vec4f, pointer:vec4f, dimensions:vec4f, trail:array<vec4f,16>, viewport:vec4f, surface:vec4f, desk:vec4f, fusion:vec4f, transforms:array<vec4f,146> }
@group(0) @binding(0) var<uniform> u:Params;
@group(0) @binding(1) var linearSampler:sampler;
@group(0) @binding(2) var media:texture_2d<f32>;
@group(0) @binding(3) var mask:texture_2d<f32>;
@group(0) @binding(4) var environment:texture_2d<f32>;
struct Varying { @builtin(position) position:vec4f, @location(0) uv:vec2f, @location(1) maskUV:vec2f,
 @location(2) world:vec2f, @location(3) rotation:vec2f, @location(4) @interpolate(flat) index:u32 }
@vertex fn vs(@builtin(vertex_index) vertex:u32, @location(0) position:vec2f, @location(1) uv:vec2f, @location(2) maskUV:vec2f)->Varying {
 var o:Varying; o.position=vec4f(position,0,1);o.uv=uv;o.maskUV=maskUV;o.index=vertex/6u;
 let pose=u.transforms[o.index];let local=(uv-.5)*u.dimensions.zw;
 o.world=vec2f(local.x*pose.z-local.y*pose.w,local.x*pose.w+local.y*pose.z)+pose.xy;o.rotation=pose.zw;return o;
}
fn hash(n:f32)->f32 { return fract(sin(n*127.1)*43758.5453); }
fn mediaColor(uv:vec2f)->vec3f {
 let color=textureSampleLevel(media,linearSampler,uv,0).rgb;
 if(u.fusion.w>.5){return select(pow((color+.055)/1.055,vec3f(2.4)),color/12.92,color<=vec3f(.04045));}
 return color;
}
fn picture(sourceUV:vec2f)->vec3f {
 let t=u.clock.x*u.pointer.w;let strength=u.pointer.z;
 var uv=sourceUV;let pointer=u.pointer.xy-.5;
 if(u.clock.z>.5){uv=(uv-.5)*.94+.5+pointer*.045;}
 if(u.clock.y>1.5&&u.clock.y<2.5){uv+=vec2f(sin(uv.y*16.0+t),cos(uv.x*14.0-t*.8))*.018*strength;}
 var color=mediaColor(clamp(uv,vec2f(0),vec2f(1)));
 if(u.clock.y>.5&&u.clock.y<1.5){
  var light=vec3f(0);let p=uv+pointer*.08;
  for(var i=0;i<4;i++){
   let n=f32(i);let curve=.38+sin(p.x*5.0+t*.45+n*.7)*.18+sin(p.x*11.0-t*.3+n)*.055;
   let d=p.y-curve-n*.045;
   let ribbon=exp(-d*d*140.0)*(.3+.7*pow(.5+.5*sin(p.x*24.0+n+t),2.0));
   light+=mix(vec3f(.02,.75,.5),vec3f(.55,.15,1),.5+.5*sin(p.x*4.0+n+t*.2))*ribbon;
  }
  color=mix(color*.55,color*.5+light*.75,strength);
 }
 if(u.clock.y>1.5&&u.clock.y<2.5){
  let p=uv*vec2f(u.dimensions.x/u.dimensions.y,1);
  let wave=sin(p.x*9.0+sin(p.y*8.0+t)+t)+cos(p.y*12.0-t*.7);
  let tint=.5+.5*cos(vec3f(0,2,4)+wave+t*.25);
  color=mix(color,color*.65+tint*.4,strength*.65);
 }
 if(u.clock.y>2.5){
  let p=(uv-.5)*vec2f(u.dimensions.x/u.dimensions.y,1);let a=atan2(p.y,p.x);let r=length(p);
  let rays=pow(.5+.5*sin(a*6.0+r*18.0-t*.7),6.0);
  let tint=.5+.5*cos(vec3f(0,2.1,4.2)+a*2.0+r*9.0-t*.35);
  color=mix(color,color*.5+tint*(.2+rays*.65),strength);
 }
 if(u.clock.w>.5){
  let p=uv*vec2f(u.dimensions.x/u.dimensions.y,1);
  for(var i=0;i<16;i++){
   let n=f32(i);let age=u.clock.x-u.trail[i].z;
   let origin=u.trail[i].xy+vec2f(sin(n*2.4+age)*.012,-age*.025);
   let delta=p-origin*vec2f(u.dimensions.x/u.dimensions.y,1);
   let glow=exp(-dot(delta,delta)*16000.0)*max(0.0,1.0-age/1.8);
   color+=vec3f(.45,.85,1)*glow*strength;
   let star=vec2f(hash(n+1.0),fract(hash(n+32.0)-t*(.01+hash(n)*.02)));
   let d=p-star*vec2f(u.dimensions.x/u.dimensions.y,1);
   color+=vec3f(.8,.7,.45)*exp(-dot(d,d)*35000.0)*(.35+.25*sin(t+n))*strength;
  }
 }
 return color;
}
@fragment fn fs(v:Varying)->@location(0) vec4f {
 let bevel=textureSampleLevel(mask,linearSampler,v.maskUV,0);if(bevel.a<.004){discard;}
 if(u.viewport.w>.5 && v.index!=u32(u.desk.z)){
  let whole=v.index==u32(u.desk.z)+1u;
  if(whole && u.fusion.z<=0.0){discard;}
  let local=(v.uv-.5)*u.dimensions.zw;let radius=length(local-u.fusion.xy);
  let reach=length(u.dimensions.zw*.5+abs(u.fusion.xy));let progress=u.fusion.z;
  let repaired=select(0.0,1.0-smoothstep(progress-.075,progress+.075,radius/reach),progress>0.0);
  let rimDistance=min(u.dimensions.z*.5-abs(local.x),u.dimensions.w*.5-abs(local.y));
  let rim=1.0-smoothstep(1.2,5.0,rimDistance);
  let healing=select(max(rim,1.0-repaired),1.0,whole);
  let edge=clamp(bevel.b,0.0,1.0)*healing;let localNormal=(bevel.rg*2.0-1.0)*healing;
  let rotated=vec2f(localNormal.x*v.rotation.x-localNormal.y*v.rotation.y,localNormal.x*v.rotation.y+localNormal.y*v.rotation.x);
  let normal=rotated/max(length(rotated),.01);
  let bend=normal*(.35+pow(edge,1.2)*6.5)+vec2f(sin(v.world.y*.021),cos(v.world.x*.018))*.15;
  let uv=v.world/u.dimensions.zw+.5;
  let inWindow=all(uv>=vec2f(0))&&all(uv<=vec2f(1));
  var color:vec3f;var alpha:f32;
  if(inWindow){
   let refracted=clamp(uv+bend/u.dimensions.zw,vec2f(0),vec2f(1));
   color=picture(refracted);
   let raw=mediaColor(refracted);
   let red=mediaColor(clamp(refracted+normal*edge*.003,vec2f(0),vec2f(1))).r;
   let blue=mediaColor(clamp(refracted-normal*edge*.003,vec2f(0),vec2f(1))).b;
   color+=vec3f(red-raw.r,0,blue-raw.b)*.8;alpha=.985;
  }else{
   let screen=u.viewport.xy+(v.world-u.surface.xy)*u.viewport.z;
   let deskUV=(screen-u.surface.zw*.5+bend*u.viewport.z)/u.desk.xy+.5;
   color=textureSampleLevel(environment,linearSampler,deskUV,0).rgb;
   let red=textureSampleLevel(environment,linearSampler,deskUV+normal*edge*.0015,0).r;
   let blue=textureSampleLevel(environment,linearSampler,deskUV-normal*edge*.0015,0).b;
   color=vec3f(red,color.g,blue)*vec3f(.96,1.015,1.035);alpha=.12+edge*.68;
   // A faint reflected sky keeps loose shards legible over the dark crystal desk.
   if(u.desk.w>.5){
    let sky=.65+.35*cos(dot(v.uv,vec2f(14.,-9.))+u.pointer.x*2.5);
    color+=vec3f(.075,.24,.38)*sky+vec3f(.21,.48,.58)*sqrt(edge);
    alpha=.27+edge*.65;
   }
  }
  let light=normalize(vec2f(-.55,-.83));let fresnel=pow(edge,.75);
  let specular=fresnel*(.18+.65*pow(max(0.0,dot(normal,light)),3.0));
  let glint=pow(max(0.0,1.0-abs(dot(v.uv-.5,vec2f(.8,.6))+(u.pointer.x-.5)*.2)*5.5),12.0)*.045;
  color=color*(1.0-fresnel*.12)+vec3f(.66,.88,1.0)*(specular+glint);
  if(progress>0.0 && progress<1.0){
   let wave=exp(-pow((radius-progress*reach)/max(7.0,reach*.04),2.0))*sin(progress*3.14159265);
   color+=vec3f(.38,.82,1.0)*wave*.65;
  }
  let paneCoverage=select(1.0,repaired,whole && progress<1.0);
  return vec4f(color,bevel.a*min(1.0,alpha+specular*.5+glint)*paneCoverage);
 }
 return vec4f(picture(v.uv)*bevel.rgb*(255.0/128.0),bevel.a);
}`;
