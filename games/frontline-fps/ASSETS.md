# 公开资源调查

检索日期：2026-11-29。这里分别记录“技术上可下载/提取”和“已核实可以随当前仓库分发”的结果。

## 已集成模型

当前本机人物接入下节的 CS HD Players Pack 九角色，枪械仍采用 CC0 资源。下面记录此前集成且继续保留的 CC0 SWAT 及现用枪械来源；各资源的许可分别记录，不将 MOD 人物标注为 CC0。

| 本地文件 | 包内原文件 | 用途 |
| --- | --- | --- |
| `assets/models/soldier.glb` | Quaternius `Swat.glb` | 保留的 CC0 SWAT、独立骨骼及持枪/蹲伏动画 |
| `assets/models/rifle.glb` | Tabasco `ak47.blend` | AK-47 第一人称和角色持枪 |
| `assets/models/pistol.glb` | Tabasco `m1911.blend` | M1911 手枪 |
| `assets/models/sniper.glb` | Tabasco `dragunov.blend` | SVD 狙击枪 |
| `assets/models/grenade.glb` | `grenade-a.glb` | 投掷物 |
| `assets/models/Textures/colormap.png` | `Textures/colormap.png` | 手雷使用的外部颜色纹理 |

[Quaternius Ultimate Modular Men](https://quaternius.com/packs/ultimatemodularcharacters.html) 的原作者页面明确列出 CC0，支持个人和商业项目。当前使用其公开 [GLB 转换](https://github.com/trebeljahr/quaternius-showcase/tree/main/public/glb/modular_men)，以 Git blob 哈希固定源文件。转换版保留骨骼和四组蒙皮网格，未包含原包动画；`scripts/prepare-frontline-character.mjs` 为游戏生成持枪姿势、Idle、Walk、Crouch、CrouchWalk，以及蓝色/沙色阵营服装。每个角色独立加载蒙皮状态，通过引擎 glTF 动画 API 更新 GPU 骨骼矩阵。

[Tabasco / Various Small Arms](https://opengameart.org/node/3609) 包含 AK-47、M4、SVD、G3、L85、Mosin 和 M1911。作者于 2023-12-15 将模型公开为公有领域，页面明确列出 CC0。原文件没有 UV 贴图；`scripts/prepare-frontline-models.py` 从旧版 BLEND 提取刚体网格、转换单位和朝向，生成分裂法线与钢材/胡桃木 PBR 材质，并测量枪口位置。原始源文件哈希和运行时 GLB 哈希都记录在 `assets/provenance.json`。

[Kenney Blaster Kit](https://kenney.nl/assets/blaster-kit) 仍提供手雷与共用色图，原包 CC0 许可保留为 `LICENSE-Kenney.txt`。人物、枪械的来源与许可汇总在 `LICENSE-Models.txt`。场景几何与合成音效为本项目原创。

另调查了 [erik90mx / Low Poly Modern Soldier](https://blendswap.com/blend/2619)，原作者同样标注 CC0；公开旧版 BLEND 存在缺失纹理和旧骨骼兼容问题，未作为运行时角色使用。

## 本机接入的 CS HD 九角色

来源为 [CS HD Players Pack](https://gamer-lab.com/eng/mdl_goldsrc/CS_HD_Players_Pack)，包含 urban、gign、gsg9、sas、vip、arctic、guerilla、leet、terror。页面署名为 Hybrid、Force2Concern、Laca、Djiesse、Jimmy Jim Jim、Mall_Security；原包 `Credits.doc` 原样保留在 `assets/models/goldsrc/`。

`scripts/prepare-frontline-goldsrc.py` 使用本地的 MDL v10 解包结果，转换默认身体部件、原始贴图和蒙皮，修正站立/蹲伏原点、单位和朝向，导出 Idle、Walk、Run、Crouch、CrouchWalk、Jump、Death、RifleAim、RifleFire、RifleReload。原始动画速率保留，GLB 内嵌贴图；每个玩家独立加载蒙皮矩阵。三角网格保留原样，转换后的 glTF 使用根级蒙皮网格，关节层级保留全局姿态与单位转换。

原包没有注明明确的再分发许可，本机接入不等于获得公开分发授权。这九个角色不属于前述 CC0 资源。`assets/models/LICENSE-GoldSrc.txt` 保留来源说明；`assets/goldsrc-provenance.json` 记录原始 MDL 与转换 GLB 的 SHA256、大小、骨骼数及动画名称。

## HUD 贴图

`assets/ui/hud-icons.png` 使用内置 `image_gen` 生成，是医疗十字与护甲盾牌的透明 RGBA 图集。原图保留透明通道，运行时通过原生 `GuiImage` 的 UV 区域取样并着色。完整提示词、尺寸、文件大小、SHA256 和取样范围记录在 `assets/ui/provenance.json`，不依赖外部图片服务。

## 闪光弹与烟雾弹

两种罐体使用引擎圆柱与立方体几何构建，通过颜色和标识带区分。烟雾使用代码生成的透明纹理及有上限的公告板池，致盲和烟雾内部遮挡通过引擎 GUI 绘制。`flashbang.wav`、`smoke.wav` 为原创确定性合成音效，与其他声音一起记录在 `assets/audio/provenance.json`，没有引入额外的第三方模型或录音。

## de_dust2

- [JackKruger/cssMapExtraction](https://github.com/JackKruger/cssMapExtraction) 提供 Source/VBSP v20 提取与 JSON 转换流水线，含实体、几何、纹理中间数据及导航网格 v9/v16 支持。README 列出的 `de_dust2` 输入实际来自 CS:S 的 **de_dust2_unlimited**，不能把它当成某一版官方 Dust2 的精确几何。仓库的输入来源另有 `source/<map>/SOURCE.md` 记录。没有据此确认原地图和贴图能在本项目中自由分发，因此未复制其资产。
- [Sketchfab 的 De_dust2 上传](https://sketchfab.com/3d-models/de-dust2-935c47ecc9574a29a72df694c4f84d5d) 提供可下载模型，上传页标注 CC BY，描述为 Counter Strike Source 地图。该标注本身不足以证明上传者有权授予底层 Valve 地图及贴图的许可，故没有将它打包入库。
- [KDany/cs2-maps](https://github.com/KDany/cs2-maps) 公开 Hammer 源文件，明确采用 CC BY-NC-SA 4.0，含来源于 Dust II 的 `de_dust2_long` 等作品。这是带非商业限制的派生作品来源，不等于官方完整地图的自由授权。

**结论**：公开的几何、BSP、导航数据和转换工具存在，技术上可以重建；目前没有核实到能直接作为本仓库自由分发资产的官方完整 Dust2 数据。当前内置地图采用原创简化路线图。

## fy_iceworld

- [HelloClyde/BBK9588-CS15-Lite](https://github.com/HelloClyde/BBK9588-CS15-Lite)（检索旧地址会重定向）README 列出了包含 `fy_iceworld` / `de_dust2` 在内的经典地图，涉及 GoldSrc BSP/PVS、纹理和 hull 碰撞。这证明存在公开的相关技术与数据来源；该项目的代码许可不能自动替代原地图和游戏资产的许可，因此未复制其中地图、纹理或武器数据。
- [DevD4v3/Capture-The-Flag](https://github.com/DevD4v3/Capture-The-Flag) 公开了 SA-MP/open.mp 地图和作者致谢，包含 Iceworld / Dust2 派生地图。这些是另一款游戏的重制数据，不能据此保证原版尺寸、贴图和授权一致。

**结论**：能找到公开重制、移植和 BSP 使用实例；这次未核实到原版 Iceworld 源地图的明确自由分发许可。内置冰域采用原创四掩体对称布局。

## 后续精确还原路径

1. 先确定目标版本：GoldSrc CS 1.6、CS:S、CS:GO 与 CS2 的 Dust2 数据格式和几何均不同。Iceworld 的社区改版也很多。
2. 使用有权使用的地图输入：GoldSrc BSP v30 + 所需 WAD，Source BSP v20 + 材质/纹理与 NAV，或者来源许可明确的 GLB + 碰撞和出生点数据。
3. 在 Engine/Extensions 层实现可复用导入能力；转换保留实体、坐标、贴图、碰撞 hull、楼梯/坡道和导航高度。游戏层只负责地图选择与规则。当前地图声明 `maps/maps.ts` 包含原创方块碰撞、出生点、AI 路线和区域标注，不是通用 BSP 替代格式。
4. 完成几何与碰撞逐区对照、出生点及路线连通测试，再更新游戏清单、资产许可和浏览器截图。本提交没有原版 BSP 导入和原图二进制。

## 虫群模型与原创前哨

- `models/swarm-spider.glb`：Guillaume “GuieA_7” Englert，[Spider (3D)](https://opengameart.org/node/77428)，原模型 758 个三角形、512×512 贴图。
- `models/swarm-scorpion.glb`：同一作者的 [Scorpion (3D)](https://opengameart.org/content/scorpion-3d)，原模型 1544 个三角形、1024×512 贴图。

两者原作与转换后的模型均按 **CC BY-SA 4.0** 提供，具体署名、改动说明、许可链接保留在 `models/LICENSE-Swarm.txt`；不属于前面 CC0 人物/枪械资产。`scripts/prepare-frontline-swarm.py` 用 Blender 读取原 BLEND，按 25 Hz 采样 IK 骨骼姿态，转换坐标和单位，并嵌入原贴图、Idle/Walk/Attack/Death 动画。转换过程固定原始文件 SHA256，输出大小与哈希记录在 `swarm-provenance.json`。

前哨地图、峡谷、设施、精英发光弱点和玩法为本项目原创；没有使用电影《星河舰队》的提取素材。
