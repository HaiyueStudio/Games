import { SKIN_SHADER } from './skinShader';

export const COSMOS_SHADER = SKIN_SHADER + `
// Rotate the noise lattice between octaves so the wisps have no preferred axis.
fn clouds(p:vec2f)->f32 {
  var q=p;
  var density=0.;
  var a=.51;
  for(var i=0;i<6;i++){
    density+=a*noise(q);
    q=mat2x2f(1.63,1.28,-1.28,1.63)*q+vec2f(6.1,2.7);
    a*=.51;
  }
  return density;
}

// Positions are fixed in their own depth plane. Only brightness oscillates.
fn stars(p:vec2f, scale:f32, depth:f32, t:f32)->vec3f {
  let uv=p*scale;
  let id=floor(uv);
  let seed=hash(id+depth*17.);
  if(seed<.38){ return vec3f(0); }
  let offset=.15+.70*vec2f(hash(id+3.1),hash(id+41.9));
  let d=abs(fract(uv)-offset)*(896./scale);
  let r2=dot(d,d);
  let pulse=.65+.35*sin(t*(.75+seed*1.21)+seed*753.);
  let radius=.40+depth*.34+seed*.29;
  let tint=mix(vec3f(.45,.72,1.),vec3f(1.,.82,.64),smoothstep(.66,.86,hash(id+19.)));
  var power=exp(-r2/(radius*radius))*(.66+pulse)*(.46+depth*.76);
  if(depth>.85 && seed>.81){
    let spikes=exp(-d.x*.30-d.y*2.7)+exp(-d.y*.21-d.x*2.7);
    power+=pulse*(.48*exp(-r2*.055)+.16*exp(-r2*.006)+.82*spikes);
  }
  return tint*power;
}

@fragment fn desk(v:Quad)->@location(0) vec4f {
  let uv=v.uv;
  let t=light.time;
  let view=vec2f(light.aspect,1.);
  let pan=(light.pointer-.5)*view;
  let p=(uv-.5)*view;
  let drift=vec2f(.002,-.0009)*t;
  let q=p+pan*.018+drift;
  let warp=vec2f(clouds(q*3.6+t*.011),clouds(q*3.8+vec2f(12.,-t*.019)))-.5;
  let n=clouds(q*5.4+warp*2.1+vec2f(4.7,.016*t));
  let folds=clouds(q*13.8+warp*4.5+n*2.8-vec2f(t*.018,0));
  let dust=clouds(q*41.+warp*6.+folds*2.3);
  // A broken diagonal nebula with a dark lane across its luminous ridge.
  let lane=uv.y-.53+.58*(uv.x-.5)+.11*sin(uv.x*7.+.5)+.69*warp.x+.24*warp.y;
  let plume=exp(-lane*lane*13.);
  let band=exp(-abs(lane+.16*(folds-.5))*8.);
  let f=clamp(n*.64+folds*.26+dust*.18,0.,1.);
  let ridge=pow(smoothstep(.23,.79,f),2.);
  let pockets=smoothstep(.24,.58,folds+.26*(dust-.5));
  let side=smoothstep(.06,.5,abs(uv.x-.5));
  let focus=.23+.77*max(side,smoothstep(.20,.49,abs(uv.y-.5)));
  let violet=vec3f(.40,.145,.76);
  let blue=vec3f(.046,.39,.84);
  let color=mix(blue,violet,smoothstep(.06,.89,uv.x+.44*warp.y+.28*sin(5.*uv.y)));
  let hot=mix(vec3f(.16,.84,1.),vec3f(1.,.38,.64),smoothstep(.25,.72,uv.x+.54*warp.x));
  var c=vec3f(.012,.023,.073)+vec3f(.028,.044,.104)*n;
  c+=focus*(color*(.19*plume+1.28*ridge*(.18+plume))+
    hot*(.13+band)*ridge*pockets*.96+vec3f(.55,.76,1.)*pow(ridge,3.)*band);
  c*=.63+.37*smoothstep(.24,.54,n+.26*(dust-.5));
  // Roll off only the gas highlights to keep loose pieces readable.
  let peak=max(c.r,max(c.g,c.b));
  c*=.92/(1.+.84*max(peak-.43,0.));
  c+=stars(p+pan*.009+drift*.5,72.,.13,t)*(.40+.48*plume);
  c+=stars(p+pan*.022+drift,33.,.56,t);
  c+=stars(p+pan*.046+drift*2.,12.,1.,t);

  // A short meteor traverses one side at a time, with long quiet intervals.
  let orbit=t/11.+.04;
  let phase=fract(orbit)*7.;
  if(phase<1.){
    let s=hash(vec2f(floor(orbit),3.1));
    let head=vec2f(.19+.68*s,.14)+vec2f(-.32,.235)*phase;
    let d=(uv-head)*view;
    let tangent=normalize(vec2f(.32*view.x,-.235));
    let tail=dot(d,tangent);
    let crossDist=abs(dot(d,vec2f(-tangent.y,tangent.x)));
    let line=exp(-crossDist*850.)*smoothstep(-.002,.001,tail)*exp(-max(0.,tail)*19.);
    c+=vec3f(.52,.88,1.)*(line+exp(-length(d)*230.))*sin(3.14159*phase);
  }
  return vec4f(linear(c),1.);
}

fn stroke(d:f32, width:f32)->f32 { return 1.-smoothstep(width,width+1.1,abs(d)); }

// Five nine-slice strips. The chamfers stay in the fixed-size corner cells.
@fragment fn ui(v:Quad)->@location(0) vec4f {
  let row=floor(v.uv.y*5.);
  let uv=vec2f(v.uv.x,fract(v.uv.y*5.));
  let t=light.time;
  let rail=row==0.; let card=row==4.;
  let primary=row==2.; let down=row==3.;
  let m=min(uv,1.-uv)*vec2f(960.,128.);
  let cut=select(18.,0.,rail);
  let bevel=(m.x+m.y-cut)*.7071;
  let edge=min(min(m.x,m.y-1.),bevel);
  let sweep=exp(-abs(fract(uv.x*.93+row*.21-t*.12)-.5)*24.);
  let ice=vec3f(.26,.91,1.);
  let blue=vec3f(.12,.52,.96);
  let gold=vec3f(1.,.68,.29);
  let ink=vec3f(.018,.046,.113);
  let pulse=.65+.35*sin(t*2.+row);
  var c=ink+vec3f(.027,.064,.106)*(1.-uv.y);
  if(rail){
    let x=min(uv.x,1.-uv.x);
    let y=m.y;
    let stepY=6.+9.*smoothstep(.155,.175,x)-9.*smoothstep(.302,.322,x);
    c+=blue*.074*exp(-y*.049);
    c+=blue*stroke(y-stepY, .85)*(.42+.52*sweep);
    c+=ice*stroke(y-2.7,.8)*(.24+.75*sweep);
    let slots=step(.72,fract(x*109.)) * step(.177,x)*step(x,.223);
    c+=ice*slots*stroke(y-15.,3.)*.59;
    c=mix(c,gold,step(.272,x)*step(x,.293)*stroke(y-15.,1.4)*(.72+.28*pulse));
    c+=ice*exp(-abs(uv.x-light.pointer.x)*12.)*exp(-y*.12)*.34;
  }else if(card){
    c+=blue*(.12*exp(-edge*.024)+.07*uv.x);
    c+=ice*stroke(edge-3.,1.)*(.43+.49*sweep);
    c+=blue*stroke(edge-10.,.68)*.46;
    c+=ice*step(m.x,70.)*stroke(edge-4.,2.1);
    c=mix(c,gold,step(abs(m.x-107.),16.)*stroke(m.y-4.,2.));
    c+=blue*stroke(uv.y*128.-21.,.45)*smoothstep(13.,124.,m.x)*.68;
  }else{
    let glow=select(blue,ice,primary);
    c+=glow*(.10+.095*(1.-uv.y)+.19*exp(-max(0.,edge)*.085));
    if(primary){ c+=vec3f(.015,.12,.14)+ice*.046*sweep; }
    if(down){ c*=.48; }
    c+=glow*stroke(edge-3.,1.55)*(.61+.27*sweep);
    c+=ice*stroke(bevel-3.,2.3)*.92;
    c+=ice*stroke(m.x-3.5,1.8)*step(abs(uv.y-.5),.115)*pulse;
    c=mix(c,select(ice,gold,primary),stroke(m.y-3.5,2.)*step(abs(uv.x-.5),.106)*(.7+.29*pulse));
    c+=glow*exp(-edge*.1)*sweep*.33;
  }
  return vec4f(linear(c),smoothstep(-.65,.65,edge));
}
`;
