# 前线交锋 / Frontline FPS

使用 Haiyue Engine 公共 API 制作的第一人称团队竞技游戏。场景由 Engine `Scene` / `Mesh3D` / PBR 渲染，HUD、菜单、雷达、武器栏和记分板由 Engine `GuiSystem` 绘制，AI 寻路使用 Engine `NavMesh`。无需在线模型服务或运行时 CDN。

## 运行

在 `Games` 仓库根目录运行：

```powershell
npm run build:target -- game:frontline-fps
```

通过 HTTP 服务打开 `games/frontline-fps/index.html`；也可在游戏大厅选择“前线交锋”。桌面浏览器需支持 WebGPU，鼠标锁定需要点击开始或点击游戏画面。

- `?map=ice-arena`：默认选择冰域。
- `?ai=1`：直接开始全 AI 对战。
- `?seed=42`：指定可复现的随机种子。
- `?verify=1`：启用浏览器验证用的确定性推进接口。

## 玩法

双方各 5 人；默认一名玩家加 9 名机器人。率先达到 40 击杀获胜，或 5 分钟后比较比分。阵亡 3 秒后重生，重生保护 2 秒。支持友军伤害过滤、护甲、爆头、移动散布、连续射击后坐表现和开镜。每次出生携带步枪、手枪、狙击枪及两枚 HE 手雷。

| 操作 | 按键 |
| --- | --- |
| 移动 / 观察 | WASD / 鼠标 |
| 射击 / 瞄准或开镜 | 鼠标左键 / 右键按住 |
| 步枪 / 手枪 / 狙击枪 | 1 / 2 / 3，或滚轮 |
| 武器选择面板 | B 打开或关闭；点击武器卡或按 1 / 2 / 3 选择 |
| 装弹 / 投掷当前道具 | R / G |
| 手雷 / 闪光弹 / 烟雾弹选择 | 4 / 5 / 6，也可在 B 面板选择 |
| 跳跃 / 蹲伏 / 疾跑 | Space / Ctrl 或 C / Shift |
| AI 接管或恢复玩家 | P |
| 全 AI 模式切换观察角色 | V |
| 记分板 / 暂停 / 音效 | Tab 按住 / Esc / M |

手柄：左摇杆移动、右摇杆瞄准、RT 射击、LT 瞄准、X 装弹、Y 换枪、LB 手雷、A 跳跃、B 蹲伏、L3 疾跑、Start 开始/暂停；R3 切换菜单指针模式。地图、音效、AI 模式和累计战绩通过引擎单槽存档保存。

小地图位于最左上角；血量和护甲以生成的透明图标搭配数字显示。战况和记分板采用当前玩家绿色、同阵营蓝色、敌方红色，记分板的姓名、击杀和死亡分别布局为固定列。底部武器列表已收进 B 键面板，面板打开时停止角色的移动、瞄准、射击与投雷输入，对局继续运行。贴图及完整生成提示词见 `assets/ui/provenance.json`。

离线暂停会冻结整场战斗。联机房间只有一名连接玩家时，暂停也会在服务端冻结所有角色、投掷物和计时；有多名玩家时只停止暂停者的输入与该角色的 AI 决策，其他角色继续对战。暂停后按键不会排队到恢复时执行，原先的 AI 控制模式会保留。

装弹消耗有限备弹，换枪会中断当前装弹。手雷带重力、碰撞反弹和延时爆炸；爆炸距离和掩体共同决定伤害。枪口光、弹道、命中反馈及爆炸效果使用有上限的渲染池。

人物已接入 CS HD Players Pack 的 Urban、GIGN、GSG9、SAS、VIP、Arctic、Guerilla、Leet、Terror 九种模型，分配给十个独立蒙皮角色；每名角色独立播放行走和蹲伏动画，死亡保留落地倒伏效果。三把枪采用 AK-47、M1911、SVD 模型，模型比例、枪口火光与曳光起点一并校准。MOD 原包未注明明确的再分发许可，模型不属于 CC0；原始署名、文件哈希及转换方式见 `ASSETS.md` 和 `assets/goldsrc-provenance.json`。

第三人称角色将下半身步态与上半身持枪、开火、装弹动画分层采样，避免行走动画中的参考双臂覆盖持枪姿势。`CharacterPose` 使用引擎公开 glTF 动画接口更新蒙皮，并通过双骨骼求解把手掌贴合 AK、M1911、SVD 各自的握把与支撑点；武器随右手移动，行走、蹲伏和上下瞄准时保持握持，装弹时允许左手离开护木。`node games/frontline-fps/verify-grip.mjs` 在真实大厅挂载中检查九角色与三种枪械的手骨对齐、腿部步态、开火和装弹，并输出近景截图。

第一人称使用当前操控或观战角色的 HD 前臂、手套与手指网格，保留原始贴图和骨骼蒙皮，只绘制前臂以下的三角面。第一、第三人称共享该角色的动画结果，切枪和装弹时保持同步；武器后坐力与移动晃动一并作用于手臂。切换观战对象或联机角色后自动匹配对应人物外观，开狙击镜和死亡时随第一人称武器隐藏。`verify-grip.mjs` 也覆盖九种第一人称外观、三把枪及装弹截图。

大厅通过 Shadow DOM 挂载游戏时，宿主返回画布实际的鼠标锁定与全屏所有者，并转发文档级锁定事件。点击开始后可直接转向、射击；释放鼠标会暂停本机对局，再点击继续可重新锁定。`GAME_HOST_CASE=frontline-fps node scripts/verify-game-host.mjs` 覆盖真实大厅输入、全屏、暂停/恢复和九角色实机展示。

沙城增加 1.8 米 A 区高台、1.44 米小道高台和两段实体楼梯；直接按方向键即可上下楼。T 区与 B 区有逐级升高的攀跳箱组，需要按 Space 跳上箱顶，也可从箱顶继续起跳。引擎 NavMesh 保留台阶/高台高度，AI 经楼梯到达高处；客户端预测与服务端复用同一套高度、落地和顶棚碰撞规则。

声音使用 9 个原创 44.1kHz PCM WAV：步枪、手枪、狙击枪分别具有独立枪声，另有击墙、自己受击、手雷爆炸、装弹、闪光弹爆鸣和烟雾弹放气声。声音通过 Engine `OwnerSafeAudioMixer` 播放，带距离衰减和左右方位，最多同时播放 32 个声音；受击声只对当前被观察的受伤角色播放。暂停、切图与销毁会停止所属声音。文件与 SHA256 在 `assets/audio/provenance.json`；可运行 `node --experimental-strip-types scripts/generate-frontline-audio.mjs` 重新生成，不使用第三方录音。

手雷爆炸包含瞬时火光、暖色动态照明、抛射碎片、向外扩散的尘环、持续约 2.6 秒的上升烟团，以及随距离减弱的短暂镜头震动。特效使用引擎原生粒子和材质，最多复用 6 组爆炸池，切图与重开时清空。

三把武器均使用实际 GLB 的枪口锚点发射视觉弹道，第一人称和其他角色的枪口带分层火焰。命中敌人时从命中部位喷出血滴，击杀后角色在约 0.65 秒内倒地，尸体保留到 3 秒重生结束；命中判定仍由原有准星瞄准射线计算。右键瞄准时可以按住左键持续开火。

狙击枪不开镜时隐藏准星；按住右键后显示圆形镜面、黑色周边和带对称刻度的大十字准星，第一人称枪模在镜内隐藏。镜面随视口尺寸等比例布局，遮罩通过原生 `GuiImage` 绘制，刻度通过 `GuiElement` 绘制。开火时镜头明显上扬、枪身后坐并抬起，约 0.46 秒后平滑复位；这是视觉反馈，不改变服务端命中射线。

游戏获得焦点时会取消 WASD、方向键和其他游戏按键的浏览器默认行为，避免 Ctrl 蹲伏移动时触发收藏、保存等操作；左右 Ctrl 都可蹲伏，也可用 C。联机输入框和菜单外的普通浏览器操作不受影响。按 F 或菜单的“全屏锁键”进入网页全屏，在支持 Keyboard Lock 的浏览器中还会捕获 Ctrl+W 等保留组合键；Esc 保留退出能力，失焦、暂停和销毁时释放键盘。Keyboard Lock 的全屏前提见 [Chrome 官方说明](https://developer.chrome.com/docs/capabilities/web-apis/keyboard-lock)。

击中墙面时生成朝向对应表面的黑色弹孔、反弹火花和渐散烟尘。粒子使用 Engine `ParticleEmitter3D` / `Particle3DRenderSystem`，随对局时间推进，暂停时冻结；弹孔最多 96 个，保留 35 秒，满额后复用最早槽位。血滴、火花与烟尘同样使用固定容量池，切图和新一局会清空。联机效果来自服务端命中事件。

## 地图与模型

- **沙城 / Dust Route**：参考 Dust2 的 T/CT 出生点、B 洞、中门、A 大道与双区路线结构，采用原创简化几何。尺寸、坡度、装饰和实际交战距离不等同于原版 `de_dust2`。
- **冰域 / Ice Arena**：参考 Iceworld 的对称竞技场、四大掩体和中央连接，采用原创几何与材质，不携带原版 `fy_iceworld` 的 BSP 或贴图。
- 武器和手雷：三把枪来自 Tabasco 的 CC0 Small Arms，手雷来自 Kenney 的 CC0 Blaster Kit。来源、原文件名、大小及 SHA256 见 [provenance.json](assets/provenance.json)，许可与作者说明保留在模型目录。

公开地图数据的检索结果、授权状态及精确还原所需的后续步骤见 [ASSETS.md](ASSETS.md)。本版本没有实现原版 BSP 加载器，也没有将简化地图标记为原版精确复刻。

## AI 控制接口

支持本机 5v5 人机/全 AI 对战，也支持权威服务器上的真人联机。菜单中的“多人联机”可填写服务器地址、房间码和昵称；空位由服务器 AI 填充。服务器运行、Render 部署、协议与当前限制见 [联机服务器说明](server/README.md)。当前尚未实现命中回溯与延迟补偿。

内置 AI 在朝向前方的 110° 水平视野内搜索目标，实体掩体和烟雾会挡住视线。目标离开视野后，AI 会解除锁定并继续巡逻。侧后方受击会让 AI 朝来袭方向转身，重新看到目标才会开火。所有控制器向同一套固定 60 Hz 战斗规则提交指令，离线和权威服务器共用该行为。

加载后使用 `window.frontline` 接入外部 AI：

```js
frontline.start();
frontline.control(0, 'external'); // 也可指定 1..9；human 仅用于角色 0
frontline.command(0, {
  forward: 1, strafe: 0, yaw: 0, pitch: 0,
  fire: false, reload: false, grenade: false,
  jump: false, crouch: false, sprint: false,
  aim: false, weapon: 'rifle', // rifle | pistol | sniper
});
const observation = frontline.snapshot();
frontline.control(0, 'ai');
frontline.observe(5);
frontline.pause();
frontline.map('ice-arena'); // 替换地图并重置整场
```

坐标为米，Y 向上，yaw / pitch 单位为弧度，yaw 0 朝向 -Z。forward / strafe 范围 -1..1。外部持续指令有效期 250 ms，需定时刷新；每名角色的指令互相独立。`snapshot()` 提供完整世界观测，供可信本机 AI 调试使用，未实现对外部控制器的战争迷雾隔离。GUI 雷达在玩家模式隐藏敌方位置，全 AI 模式显示双方位置。

失焦、暂停、切图及销毁会清除按住输入与外部队列；销毁同时移除公开桥接接口、监听器、音频和场景资源。

## 验证

```powershell
npm run typecheck -w games/frontline-fps
npm test -w games/frontline-fps
npm run build:target -- game:frontline-fps
node scripts/verify-frontline-fps.mjs
node scripts/verify-frontline-effects.mjs
$env:GAME_HOST_CASE='frontline-fps'; node scripts/verify-game-host.mjs
```

规则测试包括地图连通性、两图可复现的 90 秒 5v5 AI 对战、弹匣与备弹、装弹中断、爆头与遮挡、重生保护、手雷、胜负和资源来源。浏览器验证实际加载真实 GLB，操作原生 GUI、键盘换枪及外部控制桥，检查双图 AI 比分、暂停与销毁，输出 `artifacts/frontline-fps/` 下的截图及带源码指纹的报告。截图用于本机诊断，不冒充已建立的跨设备性能或截图基线。

闪光弹根据距离、视线朝向及实体墙遮挡判定致盲，近距离正视最强，背对时较弱；会影响自己、队友和敌人，但不扣血。烟雾弹约 1.2 秒铺开，持续 18 秒后消散，遮挡玩家与内置 AI 视线，子弹仍可穿过。每次出生配备手雷 2 枚、闪光弹 2 枚、烟雾弹 1 枚，使用后消耗库存。手柄十字键左/右切换道具，LB 投掷。持续烟雾、致盲倒计时与库存由服务端判定并同步，断线重连或中途加入能看到现有烟雾。联机协议升级为 v3，客户端和服务器需一起更新。

## 虫潮坚守 / LAST OUTPOST

在地图菜单选择“虫潮 · 坚守”，或使用 `?map=swarm-outpost`。这是全员合作模式，玩家与 AI 守军共同守住基地反应堆，坚守 300 秒获胜，反应堆耐久归零失败，不使用团队死斗的 40 击杀结算规则。联机时第一名玩家用该地图建立房间，后续玩家会加入同一守军阵营。

前期只出现少量蜘蛛，之后每 30 秒提高虫潮阶段，增加生成批量、频率和在场数量；约第 65 秒起出现重甲精英蝎子，后期精英也更频繁。重甲身体只承受常规子弹伤害的 12%，尾部发光囊受到 3.5 倍伤害。两个区域使用不同的实体命中判定，墙体仍能挡住子弹。精英在准星下会显示血量及弱点/装甲提示。死亡敌人播放原模型倒地动画，并在两秒后回收。

基地包含三面接敌路线、掩体、两座可经楼梯到达的射击平台、反应堆和两处补给箱。靠近绿色补给箱可每 20 秒补充备弹、医疗、护甲和部分投掷物。闪光弹能短暂眩晕虫群，烟雾能阻止虫群直接发现守军，手雷可用于清理密集目标。AI 守军会射击、寻找精英弱点，并在弹药或生命不足时前往补给。

敌方模型来自 Guillaume “GuieA_7” Englert 的公开 Spider / Scorpion（CC BY-SA 4.0），已转换为包含 Idle、Walk、Attack、Death 动画和内嵌原始贴图的 GLB。许可、原始文件哈希及转换说明见 `assets/models/LICENSE-Swarm.txt`、`assets/swarm-provenance.json` 和 `ASSETS.md`。

联机协议为 v3，需同时更新客户端和服务器。`node scripts/verify-frontline-swarm.mjs` 验证原生 GUI、真实 glTF、命中部位、胜负、地图切换与联机重连，输出 `artifacts/frontline-swarm/browser/`。
