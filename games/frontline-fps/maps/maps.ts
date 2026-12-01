export type MapId = 'dust-route' | 'ice-arena' | 'swarm-outpost';
export type Vec3 = { x: number; y: number; z: number };
export type Block = { x: number; y: number; z: number; w: number; h: number; d: number; kind: 'wall' | 'crate' | 'ice' | 'door' | 'stair' | 'platform' | 'rock' | 'core'; solid: boolean };
export type ArenaMap = {
  id: MapId; title: string; subtitle: string; width: number; depth: number;
  blocks: Block[]; spawns: [Vec3[], Vec3[]]; routes: Vec3[];
  areas: { name: string; x: number; z: number; radius: number }[];
};
const p = (x: number, z: number, y = 0): Vec3 => ({ x, y, z });
function arena(id: MapId, width: number, depth: number): ArenaMap {
  return { id, title: id === 'dust-route' ? '沙城 / DUST ROUTE' : '冰域 / ICE ARENA',
    subtitle: id === 'dust-route' ? '沙城路线 · 楼梯高台与攀跳箱组' : 'Iceworld 四掩体布局 · 原创竞技场',
    width, depth, blocks: [], spawns: [[], []], routes: [], areas: [] };
}
function block(m: ArenaMap, x: number, z: number, w: number, d: number, h = 5, kind: Block['kind'] = 'wall', y = h / 2): void {
  m.blocks.push({ x, y, z, w, d, h, kind, solid: true });
}
function boundary(m: ArenaMap): void {
  block(m, 0, -m.depth / 2, m.width + 2, 1.2, 7);
  block(m, 0, m.depth / 2, m.width + 2, 1.2, 7);
  block(m, -m.width / 2, 0, 1.2, m.depth, 7);
  block(m, m.width / 2, 0, 1.2, m.depth, 7);
}
function dust(): ArenaMap {
  const m = arena('dust-route', 72, 64); boundary(m);
  // B tunnels west, open middle, long A east, short A and two sites north.
  block(m, -23, 10, 6, 26, 6); block(m, -12, 19, 10, 9, 6);
  block(m, -11, 1, 10, 15, 6); block(m, -23, -17, 6, 12, 6);
  block(m, -13, -24, 14, 3, 5); block(m, 4, -10, 3, 16, 6);
  block(m, 14, 17, 10, 8, 6); block(m, 22, 2, 6, 20, 6);
  block(m, 14, -15, 10, 4, 5); block(m, 23, -27, 14, 3, 5);
  // Mid doors leave a traversable, sight-breaking central gap.
  block(m, -4.4, -7, 3.8, 1, 3.5, 'door'); block(m, 2.2, -5, 2.4, 1, 3.5, 'door');
  // Tunnel roof is solid above the player, but never blocks navigation on the floor.
  block(m, -30, 7, 6.5, 24, .5, 'wall', 4.3);
  block(m, -30, -8, 6.5, 5, .5, 'wall', 4.3);
  // A terrace has a long stair approach; short A is a second, lower fighting level.
  block(m,29,-16,10,12,1.8,'platform');
  for(let i=0;i<10;i++)block(m,29.5,-4.3-i*.6,4.5,.6,(i+1)*.18,'stair');
  block(m,11.5,-6,8,4,1.44,'platform');
  for(let i=0;i<8;i++)block(m,11,-.25-i*.5,3.5,.5,(i+1)*.18,'stair');
  // Waist-high parapets preserve views and cover without closing the stair entrances.
  block(m,33.8,-16,.4,12,.85,'wall',2.225);
  block(m,25,-21.8,2,.4,.85,'wall',2.225);
  for (const [x,z,w,d,h] of [[-29,-24,3,3,2.2],[-18,-13,2.5,3,1.6],[-5,8,3,3,1.8],[8,10,3,3,2.5],[19,-22,3,3,1.8],[30,9,2.5,3,1.8],[1,24,3,2,1.4]] as const) block(m,x,z,w,d,h,'crate');
  block(m,28,-19,2.7,2.7,1.4,'crate',2.5);
  // Each rise is below the jump apex; none can be climbed merely by walking.
  for(const [x,z,w,d,h] of [[-31.5,-20.7,1.6,1.6,.65],[-30.2,-22.1,1.8,1.8,1.3],[3.1,23.8,1.5,1.5,.7],[4.1,22.2,1.8,1.8,1.4],[5.3,20.6,2,2,2.1]] as const)block(m,x,z,w,d,h,'crate');
  m.spawns = [Array.from({length:5},(_,i)=>p(-8+i*3,27)),Array.from({length:5},(_,i)=>p(-6+i*3,-28))];
  m.routes = [p(-30,20),p(-30,-4),p(-28,-19),p(-17,-18),p(-5,-17),p(0,5),p(8,1),p(13,-6,1.44),p(31,-14,1.8),p(30,20),p(20,27)];
  m.areas = [{name:'T 出生点',x:0,z:27,radius:10},{name:'B 区',x:-28,z:-22,radius:12},{name:'B 洞',x:-30,z:6,radius:10},{name:'中门',x:0,z:0,radius:12},{name:'A 大道',x:30,z:10,radius:16},{name:'A 区',x:26,z:-20,radius:12},{name:'CT 出生点',x:0,z:-27,radius:10}];
  return m;
}
function ice(): ArenaMap {
  const m = arena('ice-arena', 36, 36); boundary(m);
  for(const x of [-7,7]) for(const z of [-6,6]) block(m,x,z,7,7,3.2,'ice');
  block(m,0,0,2,2,1.15,'crate');
  m.spawns = [Array.from({length:5},(_,i)=>p(-12+i*6,14)),Array.from({length:5},(_,i)=>p(-12+i*6,-14))];
  m.routes = [p(-14,0),p(0,-7),p(14,0),p(0,7),p(-13,-12),p(13,12)];
  m.areas = [{name:'南侧出生点',x:0,z:14,radius:8},{name:'北侧出生点',x:0,z:-14,radius:8},{name:'中央交战区',x:0,z:0,radius:24}];
  return m;
}
function outpost():ArenaMap {
  const m=arena('swarm-outpost',84,88);boundary(m);m.title='虫潮 / LAST OUTPOST';m.subtitle='合作坚守 · 守住反应堆五分钟 · 攻击精英发光弱点';
  // Broken canyon approaches converge on three entrances to a raised firing line.
  for(const [x,z,w,d,h] of [[-31,-29,9,10,6],[30,-31,10,8,7],[-17,-18,6,5,3.5],[18,-21,7,5,4],[-31,8,8,11,7],[31,8,8,11,7],[-26,30,8,12,8],[26,30,8,12,8]] as const)block(m,x,z,w,d,h,'rock');
  for(const [x,w] of [[-20,10],[-7,6],[7,6],[20,10]] as const)block(m,x,3,w,1.4,1.05);
  for(const x of [-16,16]){
    block(m,x,12,6,8,1.8,'platform');
    for(let i=0;i<10;i++)block(m,x,21.7-i*.6,3.4,.6,(i+1)*.18,'stair');
    block(m,x+(x<0?-3:3),12,.4,8,.8,'wall',2.2);
  }
  block(m,0,21,3.8,3.8,3.2,'core');
  for(const x of [-7,7])block(m,x,21,1.8,1.4,1,'crate');
  block(m,-11,33,12,5,4);block(m,11,33,12,5,4);
  m.spawns=[Array.from({length:5},(_,i)=>p(-12+i*6,12)),Array.from({length:5},(_,i)=>p(-12+i*6,27))];
  m.routes=[p(-12,8),p(0,8),p(12,8),p(-22,-3),p(22,-3),p(-7,18),p(7,18),p(-16,12,1.8),p(16,12,1.8)];
  m.areas=[{name:'反应堆',x:0,z:21,radius:5},{name:'补给站',x:-7,z:21,radius:4},{name:'补给站',x:7,z:21,radius:4},{name:'前沿防线',x:0,z:7,radius:25},{name:'虫群峡谷',x:0,z:-24,radius:35}];return m;
}
export const MAPS: Record<MapId, ArenaMap> = { 'dust-route': dust(), 'ice-arena': ice(), 'swarm-outpost':outpost() };
export function areaName(map: ArenaMap, pos: Vec3): string {
  return map.areas.find(a=>Math.hypot(pos.x-a.x,pos.z-a.z)<a.radius)?.name ?? '连接通道';
}
