/** Small deterministic world textures, generated once; HUD remains entirely Engine GUI. */
export function stoneSurface(ice=false):HTMLCanvasElement {
  const canvas=document.createElement('canvas');canvas.width=canvas.height=128;const ctx=canvas.getContext('2d')!;
  let seed=27;const random=()=>{seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed/4294967296;};
  ctx.fillStyle=ice?'#bdc9d1':'#ada38e';ctx.fillRect(0,0,128,128);
  for(let row=0;row<4;row++)for(let col=-1;col<3;col++){
    const x=col*64+(row%2)*32,y=row*32,v=Math.floor(ice?205+random()*30:195+random()*32);
    ctx.fillStyle=`rgb(${v},${Math.min(255,v+3)},${Math.min(255,v+6)})`;ctx.fillRect(x+1,y+1,62,30);
    ctx.fillStyle='rgba(255,255,255,.13)';ctx.fillRect(x+2,y+2,60,1);
  }
  for(let i=0;i<3500;i++){const v=random()>.5?255:55;ctx.fillStyle=`rgba(${v},${v},${v},${random()*.06})`;ctx.fillRect(random()*128,random()*128,1,1);}
  return canvas;
}
