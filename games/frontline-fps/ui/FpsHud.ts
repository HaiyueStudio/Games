import { GuiButton, GuiElement, GuiImage, GuiInput, GuiLabel, type GuiRect } from '@haiyue/engine/gui';
import type { AssetHandle } from '@haiyue/engine/assets';
import { GameHud } from '../../shared/ui/GameHud';
import type { MapId } from '../maps/maps';
import { WEAPONS, type Match, type WeaponId } from '../rules/model';
import type { ArenaView } from '../rendering/ArenaView';
import type { ConnectionStatus } from '../network/NetworkClient';
import { crosshairRects } from '../rendering/combatVisuals';
import { SniperScope } from './SniperScope';
import { GRENADE_TYPES, GRENADE_ORDER, grenadeCount, flashOpacity, smokeObscuration, type GrenadeKind } from '../rules/utilities';
import { raySwarm, MAX_SWARM_ENEMIES } from '../rules/swarm';
import { eye, direction, coverDistance } from '../rules/model';
import { HUD_COLORS, SCORE_COLUMNS, fighterColor, scoreRows, shortName } from './presentation';

const CHARS='前线交锋沙城冰域地图路线风格原创简化四掩体布局竞技场切换开始对战继续重新双方五人团队率先击杀获胜分钟装弹手雷步枪手枪狙击生命护甲弹匣备弹自动观战控制玩家接管暂停返回菜单结算获胜平局阵亡重生出生点中门洞区大道中央交战连接通道已就绪鼠标锁定点击画面进入游戏按键移动跳跃蹲伏疾跑瞄准换枪释放全局指令就位状态友军敌军击杀死亡时间队伍所有机器人支持音效开关开关操作帮助原生引擎按住队伍记分板静音视角房间本机与总分加载多智能体多人联机服务器地址昵称连接创建或加入断开取消仅此客户端停止输入其他玩家对战继续等待下一局错误超时正在首次唤醒可能需要一分钟重连中失败有效请输入此已另一新版本一致战场状态网络无效结束检查后重试';
type Rect = (w:number,h:number)=>GuiRect;
type FeedRow={background:GuiElement;killer:GuiLabel;weapon:GuiLabel;victim:GuiLabel;legacy:GuiLabel};
type ScoreRow={background:GuiElement;cells:GuiLabel[];id:number};
const UI_CHARS='群围整备第完成 虫潮前哨防线反应堆基地耐久守军撤离成功失守重甲精英发光弱点攻击护住后方补给箱靠近自动恢复弹药医疗波全员合作载入模型装甲减伤准备末日核心护甲囊 闪光致盲烟雾弹投掷道具选择数量左右方向键 武器选择已装备自动步枪轻便手枪精确狙击枪发射速伤害返回游戏目标敌方我方阵营控制玩家单人冻结整场对局多人房间暂停只停止自己的角色其他玩家继续…›';
const ONLINE_CHARS='全屏锁键退出键盘输入相同房间码即可一起对战联机暂停仅停止自己的输入，其他玩家继续对战请输入有效的服务器地址页面需要使用连接超时请检查后重试连接已结束正在首次唤醒可能需要一分钟客户端与服务器版本不一致无效战场状态联机协议错误此玩家已在另一连接中重新加入中断重连等待下一局创建或加入房间取消断开昵称网络地图由房间决定只能控制自己的联机角色模拟由服务器推进';
export class FpsHud {
  readonly hud:GameHud;
  private menu:GuiElement[]=[];
  private scoreboard:GuiElement[]=[];
  private teamLabels:GuiLabel[]=[];
  private teamScores:GuiLabel[]=[];
  private clock:GuiLabel;
  private goal:GuiLabel;
  private hp:GuiLabel;
  private armor:GuiLabel;
  private icons:GuiImage[]=[];
  private iconTexture:AssetHandle<GPUTexture>|null=null;private detached=false;
  private ammo:GuiLabel;
  private weapon:GuiLabel;
  private utility:GuiLabel;
  private state:GuiLabel;
  private feed:FeedRow[]=[];
  private cross:GuiElement[]=[];
  private scope:SniperScope;
  private damage:GuiElement;private blind:GuiElement;private smoke:GuiElement;private utilityButtons:GuiButton[]=[];
  private modeSubtitle:GuiLabel;private coreInfo:GuiLabel;private coreBar:GuiElement;private coreBack:GuiElement;private coreRatio=1;private targetInfo:GuiLabel;private threats:GuiElement[]=[];private coreDot:GuiElement|null=null;
  private menuTitle:GuiLabel;
  private menuInfo:GuiLabel;
  private start:GuiButton;
  private ai:GuiButton;
  private mapButtons:GuiButton[]=[];
  private rows:ScoreRow[]=[];
  private scoreHeaders:GuiLabel[]=[];
  private weaponNodes:GuiElement[]=[];
  private weaponButtons:GuiButton[]=[];
  private weaponStates:GuiLabel[]=[];
  weaponsOpen=false;
  private radar:GuiElement;
  private radarBlocks:GuiElement[]=[];
  private blips:GuiElement[]=[];
  private radarMap='';
  private rootScale=1;
  private localTag:GuiLabel;
  private connectionNodes:GuiElement[]=[];
  private connectionText:GuiLabel;
  private connectButton:GuiButton;
  private closeButton:GuiButton;private fullscreen:GuiButton;
  private url:GuiInput;private room:GuiInput;private name:GuiInput;
  connectionOpen=false;
  constructor(readonly view:ArenaView,callbacks:{start():void; map(id:MapId):void; ai():void; sound():void; menu():void; network():void; fullscreen():void; weapon(id:WeaponId):void; grenade(kind:GrenadeKind):void; weapons():void; connect(url:string,room:string,name:string):void; closeNetwork():void; defaults:{url:string;room:string;name:string}}){
    this.hud=new GameHud(view.engine,view.scene,CHARS+ONLINE_CHARS+UI_CHARS,1280,800,'load',false,{textInputHost:'browser'});
    this.hud.root.theme.colors.primary='#4d9eaf';this.hud.root.theme.fontSize=15;
    this.smoke=this.pin(new GuiElement({id:'smoke-overlay',pointerFilter:'ignore',style:{backgroundColor:'transparent'}}),(w,h)=>({x:0,y:0,width:w,height:h}));
    this.scope=new SniperScope(this.hud.root);
    this.pin(new GuiElement({pointerFilter:'ignore',style:{backgroundColor:'rgba(8,20,29,.76)',borderColor:'#3e596b',radius:4}}),(w)=>({x:w/2-163,y:12,width:326,height:62}));
    for(let i=0;i<2;i++){
      this.teamLabels.push(this.label(i?'BRAVO':'ALPHA',(w)=>({x:w/2+(i?75:-145),y:16,width:70,height:20}),10,HUD_COLORS.ally,'center'));
      this.teamScores.push(this.label('00',(w)=>({x:w/2+(i?75:-145),y:33,width:70,height:31}),23,HUD_COLORS.ally,'center'));
    }
    this.clock=this.label('05:00',(w)=>({x:w/2-60,y:18,width:120,height:29}),18,'#e4edf2','center');
    this.goal=this.label('40 KILLS',(w)=>({x:w/2-60,y:47,width:120,height:18}),9,'#91a7b5','center');
    this.coreInfo=this.label('',w=>({x:w/2-240,y:80,width:480,height:24}),12,'#b9e6d8','center');
    this.coreBack=this.pin(new GuiElement({pointerFilter:'ignore',style:{backgroundColor:'rgba(6,14,20,.7)'}}),w=>({x:w/2-155,y:107,width:310,height:7}));
    this.coreBar=this.pin(new GuiElement({pointerFilter:'ignore',style:{backgroundColor:'#72e5be'}}),w=>({x:w/2-155,y:107,width:310*this.coreRatio,height:7}));
    this.targetInfo=this.label('',(w,h)=>({x:w/2-250,y:h*.56,width:500,height:25}),12,'#ffd381','center');
    this.radar=this.pin(new GuiElement({id:'minimap',pointerFilter:'ignore',style:{backgroundColor:'rgba(8,21,30,.78)',borderColor:'#668a9b',radius:3}}),()=>({x:12,y:12,width:160,height:160}));
    this.localTag=this.label('LOCAL  /  5 vs 5',(w)=>({x:w-285,y:12,width:270,height:20}),10,'#9bb4c4','right');
    for(let i=0;i<5;i++){
      const y=42+i*22;
      this.feed.push({background:this.pin(new GuiElement({pointerFilter:'ignore',style:{backgroundColor:'rgba(6,17,25,.24)',borderColor:'transparent',radius:2}}),w=>({x:w-366,y,width:350,height:20})),
        killer:this.label('',w=>({x:w-358,y,width:112,height:20}),10,HUD_COLORS.neutral,'right'),weapon:this.label('',w=>({x:w-240,y,width:98,height:20}),9,'#a8bdc9','center'),victim:this.label('',w=>({x:w-135,y,width:112,height:20}),10,HUD_COLORS.neutral),legacy:this.label('',w=>({x:w-358,y,width:330,height:20}),10,HUD_COLORS.neutral,'right')});
    }
    for(let i=0;i<2;i++){
      this.pin(new GuiElement({pointerFilter:'ignore',style:{backgroundColor:'rgba(8,22,31,.74)',borderColor:'#3c5866',radius:4}}),(_w,h)=>({x:18+i*136,y:h-84,width:128,height:56}));
      this.icons.push(this.pin(new GuiImage({id:i?'armor-icon':'health-icon',pointerFilter:'ignore',uv:i?[.54,.08,.42,.84]:[.04,.08,.42,.84],tint:i?HUD_COLORS.ally:HUD_COLORS.self,style:{backgroundColor:'transparent',borderColor:'transparent'}}),(_w,h)=>({x:26+i*136,y:h-74,width:36,height:36})));
    }
    this.hp=this.label('',(_w,h)=>({x:65,y:h-80,width:72,height:44}),28,'#e0f8e9');
    this.armor=this.label('',(_w,h)=>({x:201,y:h-80,width:72,height:44}),28,'#dceeff');
    this.ammo=this.label('',(w,h)=>({x:w-260,y:h-111,width:230,height:46}),32,'#fff0d2','right');
    this.weapon=this.label('',(w,h)=>({x:w-260,y:h-140,width:230,height:24}),15,'#e7bd81','right');
    this.utility=this.label('',(w,h)=>({x:w-480,y:h-59,width:450,height:20}),10,'#acbdc3','right');
    this.state=this.label('',(w,h)=>({x:w/2-270,y:h*.62,width:540,height:34}),17,'#ffe1ae','center','rgba(10,22,27,.78)');
    for(let i=0;i<4;i++)this.cross.push(this.pin(new GuiElement({id:`crosshair-${i}`,pointerFilter:'ignore',style:{backgroundColor:'#d7f6e7'}}),(w,h)=>crosshairRects(w,h)[i]!));
    this.damage=this.pin(new GuiElement({pointerFilter:'ignore',style:{backgroundColor:'rgba(173,42,24,.20)'}}),(w,h)=>({x:0,y:0,width:w,height:h}));
    this.menu.push(this.pin(new GuiElement({pointerFilter:'ignore',style:{backgroundColor:'rgba(5,13,19,.62)'}}),(w,h)=>({x:0,y:0,width:w,height:h})));
    this.menu.push(this.panel((w,h)=>({x:w/2-310,y:h/2-230,width:620,height:495})));
    this.menu.push(this.label('TACTICAL ARENA  /  01',(w,h)=>({x:w/2-270,y:h/2-204,width:540,height:22}),12,'#d2ac73'));
    this.menuTitle=this.label('前线交锋',(w,h)=>({x:w/2-272,y:h/2-171,width:545,height:61}),42,'#f7ecd9');this.menu.push(this.menuTitle);
    this.modeSubtitle=this.label('5 v 5  /  多智能体团队对战',(w,h)=>({x:w/2-268,y:h/2-107,width:540,height:26}),17,'#b0c1c3');this.menu.push(this.modeSubtitle);
    this.menuInfo=this.label('',(w,h)=>({x:w/2-268,y:h/2-66,width:540,height:25}),13,'#d5be96');this.menu.push(this.menuInfo);
    (['dust-route','ice-arena','swarm-outpost'] as MapId[]).forEach((id,i)=>this.mapButtons.push(this.button(['沙城 · DUST','冰域 · ICE','虫潮 · 坚守'][i]!, (w,h)=>({x:w/2-268+i*184,y:h/2-24,width:168,height:42}),()=>callbacks.map(id))));this.menu.push(...this.mapButtons);
    this.ai=this.button('玩家控制 / P 切换AI',(w,h)=>({x:w/2-268,y:h/2+34,width:284,height:36}),callbacks.ai);this.menu.push(this.ai);
    this.menu.push(this.button('音效 / M',(w,h)=>({x:w/2+32,y:h/2+34,width:90,height:36}),callbacks.sound));
    this.fullscreen=this.button('全屏锁键 / F',(w,h)=>({x:w/2+138,y:h/2+34,width:130,height:36}),callbacks.fullscreen);this.menu.push(this.fullscreen);
    this.start=this.button('开始对战',(w,h)=>({x:w/2-268,y:h/2+88,width:536,height:48}),callbacks.start,true);this.menu.push(this.start);
    this.menu.push(this.button('多人联机',(w,h)=>({x:w/2-268,y:h/2+148,width:536,height:36}),callbacks.network));
    this.menu.push(this.label('左键射击 / 右键开镜 / B 武器 / Space 跳跃 / Ctrl 蹲伏',(w,h)=>({x:w/2-280,y:h/2+200,width:560,height:20}),12,'#94a5aa','center'));
    this.menu.push(this.label('率先 40 击杀或 5 分钟结算 · 阵亡 3 秒后重生',(w,h)=>({x:w/2-280,y:h/2+226,width:560,height:20}),12,'#94a5aa','center'));
    this.scoreboard.push(this.panel((w,h)=>({x:w/2-350,y:h/2-226,width:700,height:470})));
    this.scoreboard.push(this.label('队伍记分板',(w,h)=>({x:w/2-324,y:h/2-207,width:648,height:32}),20,'#e2eef3'));
    for(const column of SCORE_COLUMNS){const node=this.label(column.title,(w,h)=>({x:w/2+column.x,y:h/2-164,width:column.width,height:24}),11,'#88a6b8',column.key==='name'?'left':'center');this.scoreHeaders.push(node);this.scoreboard.push(node);}
    for(let i=0;i<10;i++){
      const background=this.pin(new GuiElement({pointerFilter:'ignore',style:{backgroundColor:'rgba(103,153,184,.04)',borderColor:'transparent',radius:2}}),(w,h)=>({x:w/2-326,y:h/2-128+i*31,width:652,height:29}));
      const cells=SCORE_COLUMNS.map(column=>this.label('',(w,h)=>({x:w/2+column.x,y:h/2-128+i*31,width:column.width,height:29}),14,HUD_COLORS.neutral,column.key==='name'?'left':'center'));
      this.rows.push({background,cells,id:-1});this.scoreboard.push(background,...cells);
    }
    this.scoreboard.push(this.button('返回菜单',(w,h)=>({x:w/2-100,y:h/2+200,width:200,height:30}),callbacks.menu));
    this.weaponNodes.push(this.pin(new GuiElement({pointerFilter:'ignore',style:{backgroundColor:'rgba(3,12,19,.48)'}}),(w,h)=>({x:0,y:0,width:w,height:h})));
    this.weaponNodes.push(this.panel((w,h)=>({x:w/2-280,y:h/2-245,width:560,height:490})));
    this.weaponNodes.push(this.label('武器选择',(w,h)=>({x:w/2-252,y:h/2-222,width:504,height:40}),26,'#e1f3f5'));
    this.weaponNodes.push(this.label('1 / 2 / 3 换枪   ·   4 / 5 / 6 道具   ·   G 投掷',(w,h)=>({x:w/2-252,y:h/2-180,width:504,height:22}),11,'#89a9bb'));
    (['rifle','pistol','sniper'] as WeaponId[]).forEach((id,i)=>{
      const gun=WEAPONS[id],kind=['自动步枪','轻便手枪','精确狙击枪'][i]!;
      const button=this.button('',(w,h)=>({x:w/2-252,y:h/2-146+i*78,width:504,height:68}),()=>callbacks.weapon(id),false,`weapon-pick-${id}`);this.weaponButtons.push(button);this.weaponNodes.push(button);
      this.weaponNodes.push(this.label(gun.title,(w,h)=>({x:w/2-232,y:h/2-141+i*78,width:270,height:32}),19,'#e6f1f5'));
      this.weaponNodes.push(this.label(`${kind}   /   ${gun.magazine} 发   /   ${gun.damage} 伤害`,(w,h)=>({x:w/2-232,y:h/2-108+i*78,width:370,height:22}),11,'#91aaba'));
      const state=this.label('',(w,h)=>({x:w/2+132,y:h/2-137+i*78,width:104,height:25}),11,HUD_COLORS.self,'right');this.weaponStates.push(state);this.weaponNodes.push(state);
    });
    GRENADE_ORDER.forEach((kind,i)=>{const button=this.button('',(w,h)=>({x:w/2-252+i*172,y:h/2+102,width:160,height:60}),()=>callbacks.grenade(kind),false,`grenade-pick-${kind}`);this.utilityButtons.push(button);this.weaponNodes.push(button);});
    this.weaponNodes.push(this.button('返回游戏 / B',(w,h)=>({x:w/2-100,y:h/2+188,width:200,height:32}),callbacks.weapons));
    this.connectionNodes.push(this.pin(new GuiElement({pointerFilter:'ignore',style:{backgroundColor:'rgba(5,13,19,.85)'}}),(w,h)=>({x:0,y:0,width:w,height:h})));
    this.connectionNodes.push(this.panel((w,h)=>({x:w/2-320,y:h/2-225,width:640,height:450})));
    this.connectionNodes.push(this.label('多人联机',(w,h)=>({x:w/2-280,y:h/2-203,width:560,height:40}),28,'#f4d5a2'));
    this.connectionNodes.push(this.label('服务器地址',(w,h)=>({x:w/2-280,y:h/2-154,width:560,height:20}),13,'#b5c9cf'));
    this.url=this.pin(new GuiInput({id:'online-server',value:callbacks.defaults.url,maxLength:300,style:{backgroundColor:'#213741',color:'#edf5f5',fontSize:15,padding:8}}),(w,h)=>({x:w/2-280,y:h/2-128,width:560,height:38}));
    this.connectionNodes.push(this.label('房间码',(w,h)=>({x:w/2-280,y:h/2-76,width:260,height:20}),13,'#b5c9cf'));
    this.connectionNodes.push(this.label('昵称',(w,h)=>({x:w/2+20,y:h/2-76,width:260,height:20}),13,'#b5c9cf'));
    this.room=this.pin(new GuiInput({id:'online-room',value:callbacks.defaults.room,maxLength:16,style:{backgroundColor:'#213741',color:'#edf5f5',padding:8}}),(w,h)=>({x:w/2-280,y:h/2-50,width:260,height:38}));
    this.name=this.pin(new GuiInput({id:'online-name',value:callbacks.defaults.name,maxLength:16,style:{backgroundColor:'#213741',color:'#edf5f5',padding:8}}),(w,h)=>({x:w/2+20,y:h/2-50,width:260,height:38}));
    this.connectionText=this.label('输入相同房间码即可一起对战',(w,h)=>({x:w/2-280,y:h/2+2,width:560,height:45}),13,'#e1c697');
    const connect=()=>callbacks.connect(this.url.value,this.room.value,this.name.value);this.name.onSubmit=connect;this.room.onSubmit=connect;
    this.connectButton=this.button('创建或加入房间',(w,h)=>({x:w/2-280,y:h/2+64,width:560,height:43}),connect,true);
    this.closeButton=this.button('取消',(w,h)=>({x:w/2-100,y:h/2+125,width:200,height:33}),callbacks.closeNetwork);
    this.connectionNodes.push(this.url,this.room,this.name,this.connectionText,this.connectButton,this.closeButton);
    this.connectionNodes.push(this.label('单人房间暂停整场对局，多人房间只停止自己的控制',(w,h)=>({x:w/2-280,y:h/2+180,width:560,height:20}),12,'#96aeb5','center'));
    this.blind=this.pin(new GuiElement({id:'flash-overlay',pointerFilter:'ignore',style:{backgroundColor:'transparent'}}),(w,h)=>({x:0,y:0,width:w,height:h}));
    view.scene.world.addRuntimeIntegration({onDetach:()=>{this.detached=true;for(const icon of this.icons)icon.setSource(null);this.iconTexture?.release();this.iconTexture=null;}});
  }
  async load(signal:AbortSignal):Promise<void>{const handle=await this.view.engine.assetManager!.loadTexture(new URL('./assets/ui/hud-icons.png',location.href).href,{signal,label:'Frontline generated HUD icons'});if(this.detached||signal.aborted){handle.release();return;}this.iconTexture=handle;for(const icon of this.icons)icon.setSource({get texture(){return handle.value;}});}
  private pin<T extends GuiElement>(node:T,rect:Rect):T {
    node.layout=parent=>{const s=Math.max(.55,Math.min(parent.width/1000,parent.height/680));this.rootScale=s;const r=rect(parent.width/s,parent.height/s);node.rect={x:parent.x+r.x*s,y:parent.y+r.y*s,width:r.width*s,height:r.height*s};for(const child of node.children)child.layout(node.rect);};
    return this.hud.root.add(node);
  }
  private panel(rect:Rect):GuiElement{return this.pin(new GuiElement({pointerFilter:'ignore',style:{backgroundColor:'rgba(9,20,31,.96)',borderColor:'#4b6c83',radius:6}}),rect);}
  private label(text:string,rect:Rect,size:number,tint:string,align:'left'|'right'|'center'='left',background='transparent'):GuiLabel {
    const node=this.pin(new GuiLabel({text,pointerFilter:'ignore',fontSize:size,textAlign:align,style:{color:tint,backgroundColor:background,padding:4}}),rect);
    const layout=node.layout.bind(node);node.layout=p=>{layout(p);node.setFontSize(size*this.rootScale);};return node;
  }
  private button(text:string,rect:Rect,onClick:()=>void,primary=false,id?:string):GuiButton {
    return this.pin(new GuiButton({text,onClick,...(id?{id}:{}),style:{backgroundColor:primary?'#23796e':'#1b2f3f',color:primary?'#edfff8':'#d1e1e2',borderColor:primary?'#70c4ad':'#405c72',radius:3,padding:4}}),rect);
  }
  private rebuildRadar(m:Match):void {
    for(const node of [...this.radarBlocks,...this.blips,...this.threats,...(this.coreDot?[this.coreDot]:[])])this.radar.remove(node);this.radarBlocks=[];this.blips=[];this.threats=[];this.coreDot=null;this.radarMap=m.map.id;
    for(const b of m.map.blocks){if(b.y-b.h/2>2)continue;
      const node=this.radar.add(new GuiElement({pointerFilter:'ignore',style:{backgroundColor:b.kind==='crate'?'#9b8c6a':'#677a7e'}}));
      node.layout=r=>{const s=140/Math.max(m.map.width,m.map.depth);node.rect={x:r.x+(80+b.x*s-b.w*s/2)*this.rootScale,y:r.y+(80+b.z*s-b.d*s/2)*this.rootScale,width:Math.max(1,b.w*s*this.rootScale),height:Math.max(1,b.d*s*this.rootScale)};};this.radarBlocks.push(node);
    }
    if(m.swarm){for(let i=0;i<MAX_SWARM_ENEMIES;i++)this.threats.push(this.radar.add(new GuiElement({pointerFilter:'ignore',style:{backgroundColor:'#ff9b7d',radius:3}})));this.coreDot=this.radar.add(new GuiElement({pointerFilter:'ignore',style:{backgroundColor:'#71f5cf',radius:3}}));}
    for(const p of m.fighters){const node=this.radar.add(new GuiElement({pointerFilter:'ignore',style:{backgroundColor:p.id===0?'#ffffff':p.team===0?'#70e5e1':'#efaa61',radius:3}}));this.blips.push(node);}
  }
  sync(m:Match,viewId:number,locked:boolean,tab:boolean,muted:boolean,online?:ConnectionStatus,paused=false):void {
    const p=m.fighters[viewId]??m.fighters[0]!,own=m.fighters[online?.active?online.playerId:0]!,menu=m.phase!=='playing'||paused||!!(online?.active&&!online.connected);
    const active=!menu&&!this.connectionOpen&&!this.weaponsOpen;
    for(const n of this.menu)n.setVisible(menu&&!this.connectionOpen);for(const n of this.scoreboard)n.setVisible(tab&&active);for(const n of this.connectionNodes)n.setVisible(this.connectionOpen);for(const n of this.weaponNodes)n.setVisible(this.weaponsOpen&&!menu&&!this.connectionOpen&&p.alive);
    const swarm=m.swarm;this.modeSubtitle.setText(swarm?'合作坚守 / 虫潮围攻 / 精英弱点':'5 v 5 / 多智能体团队对战');
    this.localTag.setText(online?.active?`${online.room}  /  ${online.players} ONLINE  /  ${online.ping}ms`:swarm?'CO-OP  /  LAST OUTPOST':'LOCAL  /  5 vs 5');
    this.menuTitle.setText(m.phase==='finished'?'对战结算':m.phase==='paused'||paused?'已暂停':swarm?'前哨防线':'前线交锋');
    this.menuInfo.setText(swarm?(m.phase==='finished'?(m.winner===0?'坚守成功 · 撤离完成':'基地失守 · 重新整备'):!this.view.swarmReady?'正在载入虫群模型...':m.map.subtitle):m.phase==='finished'?`ALPHA ${m.scores[0]} : ${m.scores[1]} BRAVO  /  ${m.winner==='draw'?'平局':m.winner===0?'ALPHA 获胜':'BRAVO 获胜'}`:online?.active&&paused?(online.players===1?'单人房间 · 整场对局已暂停':'多人房间 · 只停止自己的角色，其他玩家继续对战'):m.map.subtitle);
    this.start.setText(online?.active&&m.phase==='finished'?`等待下一局 ${Math.ceil(online.nextRoundIn)}s`:m.phase==='paused'||paused?'继续对战':m.phase==='finished'?'重新对战':'开始对战');
    this.start.setDisabled(!!online?.active&&(!online.connected||m.phase==='finished')||!!swarm&&!this.view.swarmReady);
    this.ai.setText(own.controller==='ai'?'AI 控制 / P 玩家接管':'玩家控制 / P AI 接管');
    this.fullscreen.setText(document.fullscreenElement?'退出全屏 / F':'全屏锁键 / F');
    this.mapButtons.forEach((b,i)=>{b.setDisabled(!!online?.active);b.style.borderColor=m.map.id===(['dust-route','ice-arena','swarm-outpost'] as MapId[])[i]?'#deb978':'#4b626b';});
    const connecting=online?.state==='connecting'||online?.state==='reconnecting';this.connectButton.setDisabled(connecting);this.closeButton.setText(online?.active?'断开连接':'取消');
    this.connectionText.setText(online?.active?online.message:'输入相同房间码即可一起对战');
    this.teamScores.forEach((n,i)=>{n.setText(String(m.scores[i]).padStart(2,'0'));n.style.color=i===own.team?HUD_COLORS.ally:HUD_COLORS.enemy;this.teamLabels[i]!.style.color=n.style.color;});
    this.clock.setText(`${Math.floor(m.remaining/60).toString().padStart(2,'0')}:${Math.floor(m.remaining%60).toString().padStart(2,'0')}`);
    if(swarm){this.teamLabels[0]!.setText('守军击杀');this.teamLabels[1]!.setText('基地耐久');this.teamScores[0]!.setText(String(swarm.kills));this.teamScores[1]!.setText(`${Math.ceil(swarm.core.hp/swarm.core.maxHp*100)}%`);}else{this.teamLabels[0]!.setText('ALPHA');this.teamLabels[1]!.setText('BRAVO');}
    this.goal.setText(swarm?`第 ${swarm.wave} 波 / 坚守`:`${m.goal} KILLS`);
    this.coreRatio=swarm?swarm.core.hp/swarm.core.maxHp:1;for(const n of [this.coreInfo,this.coreBar,this.coreBack])n.setVisible(active&&!!swarm);this.coreBar.style.backgroundColor=this.coreRatio<.3?'#f19b76':'#72e5be';
    this.coreInfo.setText(swarm?`虫群 ${swarm.enemies.filter(e=>e.hp>0).length} · 精英 ${swarm.enemies.filter(e=>e.hp>0&&e.kind==='elite').length} · 靠近补给箱自动补给`:'');
    const aimFrom=eye(p),aimDirection=direction(p.yaw,p.pitch),target=swarm?raySwarm(m,aimFrom,aimDirection,coverDistance(m.map,aimFrom,aimDirection,80)):null;
    this.targetInfo.setVisible(active&&!!target);this.targetInfo.setText(target?`${target.enemy.kind==='elite'?'重甲精英':'虫群'}  ${Math.ceil(target.enemy.hp)} / ${Math.ceil(target.enemy.maxHp)}  ${target.enemy.kind==='elite'?(target.weak?'弱点 x3.5':'装甲减伤'):''}`:'');this.targetInfo.style.color=target?.weak?'#a1ffd0':'#ffd381';
    this.hp.setText(String(Math.ceil(p.hp)));this.armor.setText(String(Math.ceil(p.armor)));this.hp.style.color=p.hp<=25?'#ff9b9b':'#e0f8e9';this.icons[0]!.setTint(p.hp<=25?HUD_COLORS.enemy:HUD_COLORS.self);
    const ammo=p.ammo[p.weapon];this.ammo.setText(`${String(ammo.clip).padStart(2,'0')}  /  ${ammo.reserve}`);this.weapon.setText(`${WEAPONS[p.weapon].title}${p.reload>0?'  装弹中':''}`);
    this.utility.setText(`G ${GRENADE_TYPES[p.utility].title} ×${grenadeCount(p,p.utility)}   4/5/6 选择   B 武器   M ${muted?'静音':'音效开'}`);
    const message=!p.alive?`阵亡 · ${Math.ceil(p.respawn)} 秒后重生`:p.reload>0?`装弹 ${p.reload.toFixed(1)} s`:!locked&&p.controller==='human'?'点击画面锁定鼠标 · Esc 暂停':p.controller==='ai'?`AI 观战 · ${p.name} · P 接管 / V 切换视角`:'';
    this.state.setText(message);this.state.setVisible(active&&!!message);
    this.feed.forEach((row,i)=>{
      const entry=m.feed[i],killer=entry?.actor===undefined?undefined:m.fighters[entry.actor],victim=entry?.victim===undefined?undefined:m.fighters[entry.victim],structured=!!killer&&!!victim,related=entry?.actor===own.id||entry?.victim===own.id,show=!!entry&&active;
      row.background.setVisible(show);row.background.style.backgroundColor=related?'rgba(18,62,39,.20)':'rgba(6,17,25,.24)';row.background.style.borderColor=related?'rgba(99,212,144,.25)':'transparent';
      for(const n of [row.killer,row.weapon,row.victim])n.setVisible(show&&structured);row.legacy.setVisible(show&&!structured);
      if(killer&&victim){row.killer.setText(shortName(killer.name));row.victim.setText(shortName(victim.name));row.killer.style.color=fighterColor(killer,own);row.victim.style.color=fighterColor(victim,own);row.weapon.setText(`${entry?.weapon==='grenade'?'HE':entry?.weapon?WEAPONS[entry.weapon].title:'›'}${entry?.headshot?' HS':''} ›`);row.weapon.style.color=related?HUD_COLORS.self:'#b2c6d3';}
      else{row.legacy.setText(entry?.text??'');row.legacy.style.color=entry?.team===own.team?HUD_COLORS.ally:HUD_COLORS.enemy;}
    });
    const from=eye(p),forward=direction(p.yaw,p.pitch),fog=smokeObscuration(m,from,{x:from.x+forward.x*1.2,y:from.y+forward.y*1.2,z:from.z+forward.z*1.2});
    this.smoke.setVisible(!menu&&p.alive&&fog>.001);this.smoke.style.backgroundColor=`rgba(154,163,169,${fog*.97})`;
    const white=flashOpacity(p);this.blind.setVisible(!menu&&p.alive&&white>.001);this.blind.style.backgroundColor=`rgba(255,255,250,${white})`;
    this.utilityButtons.forEach((button,i)=>{const kind=GRENADE_ORDER[i]!;button.setText(`${GRENADE_TYPES[kind].key} ${GRENADE_TYPES[kind].title} ×${grenadeCount(p,kind)}`);button.setDisabled(!p.alive||grenadeCount(p,kind)===0);button.style.borderColor=p.utility===kind?'#79d3a0':'#486274';});
    this.damage.setVisible(!menu&&p.damageFlash>0);
    this.scope.setVisible(active&&p.alive&&p.weapon==='sniper'&&p.aiming);
    this.cross.forEach(n=>{n.setVisible(active&&p.alive&&p.weapon!=='sniper');n.style.backgroundColor=p.hit>0?'#ffac72':'#ddf9ec';});
    this.weaponButtons.forEach((button,i)=>{const selected=p.weapon===(['rifle','pistol','sniper'] as WeaponId[])[i];button.setDisabled(!p.alive);button.style.backgroundColor=selected?'#173d36':'#152b3a';button.style.borderColor=selected?'#59ba8a':'#3a5568';this.weaponStates[i]!.setText(selected?'已装备':`选择 [${i+1}]`);this.weaponStates[i]!.style.color=selected?HUD_COLORS.self:'#a7bfce';});
    const sorted=scoreRows(m,own);this.rows.forEach((row,i)=>{const f=sorted[i];row.id=f?.id??-1;if(!f)return;const tint=fighterColor(f,own),values=[f.team===0?'ALPHA':'BRAVO',f.name,String(f.kills),String(f.deaths),f.controller==='ai'?'AI':f.id===own.id?'YOU':'PLAYER'];row.background.style.backgroundColor=f.id===own.id?'rgba(61,137,91,.18)':f.team===own.team?'rgba(57,113,167,.06)':'rgba(168,75,82,.06)';row.cells.forEach((cell,j)=>{cell.setText(values[j]!);cell.style.color=tint;});});
    if(this.radarMap!==m.map.id)this.rebuildRadar(m);
    this.blips.forEach((node,i)=>{const f=m.fighters[i]!;node.style.backgroundColor=fighterColor(f,own);node.setVisible(f.alive&&(f.team===own.team||(!online?.active&&own.controller==='ai')));node.layout=r=>{const s=140/Math.max(m.map.width,m.map.depth);node.rect={x:r.x+(80+f.pos.x*s-2)*this.rootScale,y:r.y+(80+f.pos.z*s-2)*this.rootScale,width:4*this.rootScale,height:4*this.rootScale};};});
    this.threats.forEach((node,i)=>{const e=swarm?.enemies[i];node.setVisible(!!e&&e.hp>0);if(e){node.style.backgroundColor=e.kind==='elite'?'#ffd279':'#ff9b7d';node.layout=r=>{const s=140/Math.max(m.map.width,m.map.depth),size=e.kind==='elite'?6:3;node.rect={x:r.x+(80+e.pos.x*s-size/2)*this.rootScale,y:r.y+(80+e.pos.z*s-size/2)*this.rootScale,width:size*this.rootScale,height:size*this.rootScale};};}});
    if(this.coreDot&&swarm){this.coreDot.layout=r=>{const s=140/Math.max(m.map.width,m.map.depth);this.coreDot!.rect={x:r.x+76*this.rootScale,y:r.y+(76+swarm.core.pos.z*s)*this.rootScale,width:8*this.rootScale,height:8*this.rootScale};};}
    this.hud.root.root.markDirty();
  }
  hit(x:number,y:number):boolean{return this.hud.hit(x,y,this.view.engine.canvas!);}
  showConnection(open:boolean):void{this.connectionOpen=open;}
  showWeapons(open:boolean):void{this.weaponsOpen=open;}
  snapshot(){
    const label=(n:GuiLabel)=>({text:n.text,color:n.style.color,fontSize:n.fontSize,visible:n.visible,rect:{...n.rect}});
    return {...this.hud.snapshot(),survival:{visible:this.coreInfo.visible,coreRatio:this.coreRatio,info:label(this.coreInfo),target:label(this.targetInfo),ready:this.view.swarmReady},radar:{...this.radar.rect},
      vitals:{textureReady:!!this.iconTexture,health:label(this.hp),armor:label(this.armor),icons:this.icons.map(n=>({id:n.id,rect:{...n.rect},loaded:!!n.source}))},
      killFeed:this.feed.map(row=>({visible:row.background.visible,background:row.background.style.backgroundColor,killer:label(row.killer),weapon:label(row.weapon),victim:label(row.victim)})),
      scoreboard:{visible:this.scoreHeaders[0]?.visible,headers:this.scoreHeaders.map(label),rows:this.rows.map(row=>({id:row.id,cells:row.cells.map(label)}))},
      utilities:{selected:this.utility.text,flashVisible:this.blind.visible,flashColor:this.blind.style.backgroundColor,smokeVisible:this.smoke.visible,buttons:this.utilityButtons.map((n,i)=>({kind:GRENADE_ORDER[i],id:n.id,rect:{...n.rect},visible:n.visible,disabled:n.disabled}))},
      weapons:{open:this.weaponsOpen,buttons:this.weaponButtons.map((n,i)=>({weapon:(['rifle','pistol','sniper'] as WeaponId[])[i],id:n.id,rect:{...n.rect},visible:n.visible,disabled:n.disabled}))},
      crosshair:this.cross.map(n=>({...n.rect})),crosshairVisible:this.cross.some(n=>n.visible),scope:this.scope.snapshot(),
      connection:{open:this.connectionOpen,focus:this.hud.system.focus.focused?.id,fields:[this.url,this.room,this.name].map(n=>({id:n.id,value:n.value,focused:n.focused,selection:[n.selectionStart,n.selectionEnd]}))}};
  }
}
