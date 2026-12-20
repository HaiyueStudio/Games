/** Linear-light output to two sRGB targets. The UI and desk share the same noise and light source. */
export const CRYSTAL_SHADER = `
struct Light { pointer:vec2f, time:f32, aspect:f32 }
@group(0) @binding(0) var<uniform> light:Light;
struct Quad { @builtin(position) pos:vec4f, @location(0) uv:vec2f }
@vertex fn fullscreen(@builtin(vertex_index) i:u32) -> Quad {
  let uv=vec2f(f32((i<<1u)&2u),f32(i&2u));
  return Quad(vec4f(uv*vec2f(2,-2)+vec2f(-1,1),0,1),uv);
}
fn linear(c:vec3f)->vec3f { return pow(clamp(c,vec3f(0),vec3f(1)),vec3f(2.2)); }
fn hash(p:vec2f)->f32 {
  var q=fract(vec3f(p.xyx)*vec3f(.1031,.1030,.0973));
  q+=dot(q,q.yzx+33.33);
  return fract((q.x+q.y)*q.z);
}
fn noise(p:vec2f)->f32 {
  let i=floor(p); let f=fract(p); let a=f*f*(3.-2.*f);
  return mix(mix(hash(i),hash(i+vec2f(1,0)),a.x),mix(hash(i+vec2f(0,1)),hash(i+1.),a.x),a.y);
}
fn field(p:vec2f,t:f32)->f32 {
  let q=mat2x2f(1.68,1.28,-1.28,1.68)*p;
  return .62*noise(p+vec2f(t,.18*t))+.27*noise(q-vec2f(.34*t,.75*t))+.11*noise(q*2.25+t*.55);
}
fn flare(p:vec2f)->f32 {
  let d=abs(p);
  return .32*exp(-4.*length(p))+exp(-dot(d,vec2f(5,42)))+exp(-dot(d,vec2f(38,3)));
}
fn dust(p:vec2f, t:f32)->f32 {
  let cell=floor(p); let seed=hash(cell);
  let q=fract(p)-.16-.68*vec2f(hash(cell+13.),hash(cell+57.));
  let blink=.5+.5*sin(t*(1.+seed)+seed*91.);
  let star=select(0.,flare(q*3.)*blink,seed>.87);
  return star+(.23+.65*blink)*smoothstep(.34,.8,seed)*exp(-dot(q,q)*2400.);
}
fn spot(uv:vec2f)->f32 {
  let v=(uv-light.pointer)*vec2f(light.aspect,1);
  return exp(-dot(v,v)*15.);
}
@fragment fn desk(v:Quad)->@location(0) vec4f {
  let uv=v.uv; let t=light.time;
  let p=uv*vec2f(light.aspect,1.);
  let side=abs(uv.x*2.-1.); let edge=smoothstep(.12,1.,max(side,abs(uv.y-.5)*1.6));
  let halo=spot(uv);
  let warp=field(p*2.6,.14*t);
  let fog=field(p*4.2+vec2f(warp*1.6,-warp),-.12*t);
  let violet=vec3f(.51,.23,.97); let aqua=vec3f(.07,.92,1.);
  let hue=mix(violet,aqua,smoothstep(.16,.82,warp+.19*sin(uv.x*6.-uv.y*5.+.25*t)));
  var c=mix(vec3f(.036,.074,.205),vec3f(.096,.207,.395),fog+.15*warp);
  c+=hue*(.06+.52*edge)*fog*fog+vec3f(.055,.14,.19)*halo;
  // Two folded noise contours form refracted light ribbons below the crystal faces.
  let wave=abs(fog-.47+.14*sin(uv.y*5.+warp*4.+.28*t));
  let ribbon=exp(-wave*20.)*.18+exp(-wave*116.)*.29;
  c+=hue*ribbon*(.055+edge*.95+halo*.48);
  let grains=dust(p*15.+vec2f(.03,-.065)*t,t)+.48*dust(p*30.-vec2f(0,.05)*t,t);
  c+=vec3f(.74,.92,1.)*grains*(.24+.8*edge+.4*halo);
  c+=(hash(floor(v.pos.xy))-.5)*.011;
  return vec4f(linear(c),1);
}

// A cluster of long hexagonal quartz points. Positions are given as root and tip,
// with an independent slant, width and crown cut for each instance.
struct Gem { @builtin(position) pos:vec4f, @location(0) local:vec2f, @location(1) uv:vec2f, @location(2) @interpolate(flat) id:f32 }
@vertex fn gemVertex(@builtin(vertex_index) i:u32,@builtin(instance_index) instance:u32)->Gem {
  let stones=array<vec4f,12>(
    vec4f(-.05,.04,.204,.19),vec4f(-.04,.02,.079,.39),vec4f(-.02,.57,.065,.28),
    vec4f(-.03,.77,.112,.52),vec4f(-.01,1.04,.226,.82),vec4f(.012,1.03,.097,.55),
    vec4f(.13,1.09,.33,.89),vec4f(.21,-.09,.35,.117),vec4f(-.03,.19,.116,.26),
    vec4f(-.04,.39,.037,.57),vec4f(-.012,.98,.158,.735),vec4f(.064,-.06,.198,.14));
  let id=f32(instance); let s=stones[instance%12u];
  let right=instance>=12u;
  let mirror=select(vec2f(1),vec2f(-1,-1),right);
  let base=select(s.xy,1.-s.xy,right);
  let scale=vec2f(light.aspect,1.);
  let offset=(s.zw-s.xy)*mirror*scale;
  let dir=normalize(offset);
  let local=vec2f((f32(i&1u)*2.-1.)*1.04,f32(i>>1u)*1.02);
  let span=length(offset)*(.085+.116*hash(vec2f(id,7.)))*min(1.,light.aspect*1.45);
  let drift=(light.pointer-.5)*.013*local.y;
  let uv=base+(offset*local.y+vec2f(-dir.y,dir.x)*span*local.x)/scale+drift;
  return Gem(vec4f(uv*vec2f(2,-2)+vec2f(-1,1),0,1),local,uv,id);
}
@fragment fn gem(v:Gem)->@location(0) vec4f {
  let seed=hash(vec2f(v.id,18.)); let t=light.time;
  let x=v.local.x; let y=v.local.y;
  let apex=.37*sin(v.id*18.);
  let a=(x-apex)/(1.-sign(apex-x)*(-apex));
  let crown=.22+seed*.19;
  let outline=min(1.-abs(x), (1.-y)/crown-abs(a));
  let aa=max(fwidth(outline)*.74,.001);
  let coverage=smoothstep(-aa,aa,outline);
  let ridge=.20*sin(12.*seed);
  let facet=abs(x-ridge);
  let hip=1.-crown*(1.24-.42*facet);
  let top=y-hip;
  let inner=x-ridge-(apex-ridge)*max(0.,top)/(1.-hip);
  let face=mix(mix(.51,.17,smoothstep(ridge-aa,ridge+aa,x)),mix(.72,.36,smoothstep(-aa,aa,inner)),smoothstep(-.006,.006,top));
  let cut=.19*smoothstep(.48-aa,.48+aa,x-.21*y)*(1.-smoothstep(-.006,.006,top));
  if(coverage<=0.){discard;}
  let halo=spot(v.uv);
  let cold=mix(vec3f(.38,.39,.99),vec3f(.12,.9,1.),.5+.5*sin(3.7*v.id+v.uv.y*3.+.17*t));
  let n=field(vec2f(x*1.3+seed*9.,y*3.8),.18*t);
  let reflection=abs(fract(.22*x+y*.84+seed+.13*n-.073*t)-.5);
  let glitter=exp(-reflection*32.)+.26*exp(-reflection*8.);
  let lit=.54+.28*sin(seed*35.+t*.65+v.uv.y*4.)+.54*halo;
  var c=vec3f(.025,.057,.21)+cold*((face+cut)*lit+.24*n+.23*glitter);
  c+=vec3f(.44,.75,1.)*(.08*noise(vec2f(x*35.,y*1.4))+.38*pow(y,5.));
  let seam=min(min(abs(inner),abs(top)*3.),abs(outline));
  c+=vec3f(.53,.89,1.)*(.38*exp(-seam*65.)+.09*exp(-seam*13.))*(.6+glitter+halo);
  let pin=flare(vec2f((x-ridge)*.48,(y-hip)*3.));
  c+=vec3f(.83,.97,1.)*pin*pow(.5+.5*sin(9.*v.id+1.48*t),5.);
  return vec4f(linear(c),(.68+.25*seed)*coverage);
}

// Five nine-slice rows: rails, idle, highlighted, pressed and modal glass.
@fragment fn ui(v:Quad)->@location(0) vec4f {
  let row=floor(v.uv.y*5.); let uv=vec2f(v.uv.x,fract(v.uv.y*5.));
  let rail=row==0.; let card=row==4.; let panel=rail||card;
  let t=light.time; let x=uv.x; let y=uv.y;
  let pos=vec2f(x*select(3.,9.,rail),y);
  let n=field(pos*1.6+row,t*.22);
  let k=sin(x*8.+y*1.3+row+t*.43+n*2.);
  let tint=mix(vec3f(.47,.31,1.),vec3f(.045,.91,1.),.5+.5*k);
  let margins=min(uv,1.-uv)*vec2f(7.5,1.);
  let corner=select(.168,.026,rail);
  let border=min(min(margins.x,margins.y),(margins.x+margins.y-corner)*.707);
  let mask=smoothstep(-.012,.012,border);
  let edge=exp(-abs(border)*13.);
  let caustic=exp(-abs(n-.48+.13*sin(6.*x+2.*y+t*.33))*40.);
  let sweep=exp(-abs(fract(x*.86+y*.096+row*.23-t*.095)-.5)*41.);
  let gleam=exp(-abs(x-light.pointer.x)*14.);
  var c=vec3f(.041,.096,.255)+tint*(.08+n*.18+.27*edge);
  if(panel){
    let rim=select(.12,1.,rail);
    let facets=fract(x*6.+y*.48+.16*n);
    c+=tint*(edge*(.42+.35*gleam)+rim*(.09*facets+.13*caustic+.11*sweep));
    c+=vec3f(.58,.89,1.)*(exp(-abs(border-.029)*150.)*.92+exp(-abs(border-.085)*155.)*.27);
    c+=vec3f(.61,.95,1.)*dust(pos*2.4,t)*(.3+.58*edge);
  }else{
    let primary=row==2.;
    let base=select(vec3f(.39,.77,.99),vec3f(.64,.53,1.),primary);
    let bevel=.04+.14*(1.-smoothstep(.135,.155,border))+.21*(1.-smoothstep(.06,.08,border));
    c=mix(base,vec3f(.925,.988,1.),.46+.21*cos(y*4.)+.11*n);
    c+=tint*(.06*caustic+.23*sweep+.05*n)-bevel*vec3f(.9,.61,.28);
    c+=vec3f(.79,.97,1.)*(.56*exp(-abs(border-.048)*63.)+.21*exp(-abs(border-.135)*85.));
    c+=vec3f(.34,.52,.68)*exp(-abs(margins.x+margins.y-.29)*34.);
    if(row==3.){c*=vec3f(.69,.81,.94);}
  }
  c+=vec3f(.75,.96,1.)*sweep*edge*.9;
  return vec4f(linear(c),mask);
}
`;
