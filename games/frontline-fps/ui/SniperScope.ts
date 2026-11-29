import { GuiElement, GuiImage, type GuiRect, type GuiRoot } from '@haiyue/engine/gui';
import { scopeGeometry } from '../rendering/combatVisuals';

/** The canvas is a static alpha texture; the Engine GUI owns all drawing and GPU resources. */
function apertureTexture():HTMLCanvasElement {
  const canvas=document.createElement('canvas');canvas.width=canvas.height=1024;
  const c=canvas.getContext('2d')!,r=512;
  c.fillStyle='#000';c.fillRect(0,0,1024,1024);
  c.globalCompositeOperation='destination-out';c.beginPath();c.arc(r,r,r-1,0,Math.PI*2);c.fill();
  c.globalCompositeOperation='source-over';
  const shade=c.createRadialGradient(r,r,r*.90,r,r,r);shade.addColorStop(0,'rgba(0,0,0,0)');shade.addColorStop(.6,'rgba(0,0,0,.16)');shade.addColorStop(.93,'rgba(0,0,0,.72)');shade.addColorStop(1,'#000');
  c.fillStyle=shade;c.fillRect(0,0,1024,1024);
  return canvas;
}

export class SniperScope {
  private nodes:GuiElement[]=[];
  private mask:GuiImage;
  private reticle:GuiElement[]=[];
  constructor(root:GuiRoot){
    let width=1280,height=800,geometry=scopeGeometry(width,height);
    const fit=(w:number,h:number)=>{if(w!==width||h!==height){width=w;height=h;geometry=scopeGeometry(w,h);}return geometry;};
    const place=<T extends GuiElement>(node:T,rect:(w:number,h:number)=>GuiRect):T=>{
      node.layout=p=>{const r=rect(p.width,p.height);node.rect={...r,x:r.x+p.x,y:r.y+p.y};};
      this.nodes.push(node);return root.add(node);
    };
    for(let i=0;i<4;i++)place(new GuiElement({id:`scope-surround-${i}`,visible:false,pointerFilter:'ignore',style:{backgroundColor:'#000',borderColor:'transparent',radius:0}}),(w,h)=>fit(w,h).surround[i]!);
    this.mask=place(new GuiImage({id:'scope-aperture',visible:false,pointerFilter:'ignore',source:apertureTexture(),style:{backgroundColor:'transparent',borderColor:'transparent',radius:0}}),(w,h)=>fit(w,h).lens);
    for(let i=0;i<geometry.reticle.length;i++)this.reticle.push(place(new GuiElement({id:`scope-reticle-${i}`,visible:false,pointerFilter:'ignore',style:{backgroundColor:'#080b0c',borderColor:'transparent',radius:0}}),(w,h)=>fit(w,h).reticle[i]!));
  }
  setVisible(visible:boolean):void{for(const node of this.nodes)node.setVisible(visible);}
  snapshot(){return {visible:this.mask.visible,lens:{...this.mask.rect},reticle:this.reticle.map(n=>({...n.rect}))};}
}
