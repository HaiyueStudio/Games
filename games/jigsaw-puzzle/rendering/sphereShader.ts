/** Each triangle belongs to a curved face. Both projections use the original
 * unit direction for sampling, including triangles crossing the longitude seam. */
export const SPHERE_SHADER = /* wgsl */ `
struct Scene {
  view: vec4f, angles: vec4f, sizes: vec4f, drag: vec4f, uv: vec4f,
  tiles: array<vec4f,92>
}
@group(0) @binding(0) var<uniform> u: Scene;
@group(0) @binding(1) var linearSampler: sampler;
@group(0) @binding(2) var picture: texture_2d<f32>;
struct Out {
  @builtin(position) position: vec4f,
  @location(0) direction: vec3f,
  @location(1) normal: vec3f,
  @location(2) edge: f32,
  @location(3) @interpolate(flat) flags: vec4f,
}
fn project(p:vec2f)->vec4f {
  return vec4f((p-u.view.xy)*vec2f(2,-2)/u.view.zw,0,1);
}
@vertex fn vs(@location(0) direction:vec3f, @location(1) cap:vec3f, @location(2) edge:f32,
              @location(3) face:f32, @builtin(instance_index) layer:u32)->Out {
  let tile=u.tiles[u32(face)];
  let a=u.angles;
  let z=direction.z*a.x-direction.x*a.y;
  var n=vec3f(direction.x*a.x+direction.z*a.y,direction.y*a.z-z*a.w,z*a.z+direction.y*a.w);
  let chosen=face==u.sizes.z;
  let lifted=face==u.drag.z;
  var pos=n.xy*u.sizes.x;
  if(layer!=0u){
    n=cap;
    pos=select(tile.xy,u.drag.xy,lifted)+n.xy*u.sizes.y*select(1.,1.26,lifted);
    if(layer==1u){pos+=vec2f(1.5,3.8);}
    if(tile.z>0.5 || (layer==2u && lifted) || (layer==3u && !lifted)){pos=vec2f(-100000.);}
  }
  return Out(project(pos),direction,n,edge,vec4f(f32(layer),tile.z,select(0.,1.,chosen),tile.w));
}
@fragment fn fs(v:Out)->@location(0) vec4f {
  let n=normalize(v.normal);
  let direction=normalize(v.direction);
  let loose=v.flags.x>0.;
  let distance=v.edge/max(fwidth(v.edge),.0001);
  let bevel=1.-smoothstep(.35,3.1,distance);
  let cut=1.-smoothstep(.1,1.05,distance);
  if(n.z<0.){discard;}
  if(v.flags.x==1.){return vec4f(.012,.018,.026,.52);}
  let uv=vec2f(.5+atan2(direction.x,direction.z)/6.2831853,.5+asin(clamp(direction.y,-1.,1.))/3.14159265);
  let coord=mix(u.uv.xy,u.uv.zw,uv);
  let source=textureSampleLevel(picture,linearSampler,coord,0.).rgb;
  let placed=v.flags.y>.5;
  let highlighted=v.flags.z>.5 && (loose || u.drag.w>.5);
  let rim=pow(1.-max(n.z,0.),3.);
  let light=normalize(vec3f(-.48,-.66,.77));
  let diffuse=max(dot(n,light),0.);
  let spec=pow(max(dot(n,normalize(light+vec3f(0,0,1))),0.),48.);
  let warm=vec3f(1.,.69,.23);
  let cool=vec3f(.29,.75,1.);
  let accent=select(cool,warm,v.flags.w>.5);
  var color=source;
  if(!loose && !placed){
    let frost=vec3f(.015,.047,.085)+vec3f(.024,.062,.093)*diffuse;
    color=frost+source*select(.30,.68,highlighted);
    if(highlighted){color+=vec3f(.12,.071,.012);}
  }
  color*=select(.58+.55*diffuse,.56+.60*diffuse,loose);
  if(loose){
    let glint=pow(max(0.,dot(n,normalize(vec3f(-.17,-.20,1.)))),98.);
    color+=vec3f(.78,.93,1.)*(glint*.20 + .018);
  }
  color+=vec3f(.68,.86,1.)*(rim*.44+spec*select(.12,.025,loose));
  if(u.sizes.w<.5){
    let line=select(accent*.51,warm,highlighted);
    let edgeLight=select(line,vec3f(.84,.94,1.)*.52,loose || placed);
    color=mix(color,edgeLight,bevel*.76);
    color=mix(color,vec3f(.006,.015,.028),cut*.91);
    if(highlighted){color+=warm*(.13+.96*(1.-smoothstep(1.,4.,distance)));}
  }
  return vec4f(color,1.);
}

struct Shadow { @builtin(position) position: vec4f, @location(0) p: vec2f }
@vertex fn shadowVs(@builtin(vertex_index) i:u32)->Shadow {
  let p=(vec2f(f32((i<<1u)&2u),f32(i&2u))*2.-1.)*1.4;
  return Shadow(project(p*u.sizes.x),p);
}
@fragment fn shadowFs(v:Shadow)->@location(0) vec4f {
  let d=length(v.p);
  let shade=1.-smoothstep(.93,1.18,length(v.p-vec2f(.028,.072)));
  let ring=1.-smoothstep(.001,.006,abs(d-1.043));
  let ticks=step(.91,cos(atan2(v.p.x,v.p.y)*72.))*(1.-smoothstep(.003,.011,abs(d-1.06)));
  let trace=max(ring,ticks);
  return vec4f(mix(vec3f(.01,.012,.026),vec3f(.95,.72,.36),trace),max(shade*.64,trace*.59));
}
`;
