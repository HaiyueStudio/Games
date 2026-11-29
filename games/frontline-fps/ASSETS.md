# 公开资源调查

检索日期：2026-11-29。这里分别记录“技术上可下载/提取”和“已核实可以随当前仓库分发”的结果。

## 已集成模型

[Kenney Blaster Kit](https://kenney.nl/assets/blaster-kit) 页面标明 CC0，2.1 版增加了箱子、消音器、投掷物和烟雾。下载包中的 `License.txt` 也明确允许个人、教育和商业使用。我们直接保留该许可；无需账号或付费购买，游戏运行时从本地加载。

| 本地文件 | 包内原文件 | 用途 |
| --- | --- | --- |
| `assets/models/rifle.glb` | `blaster-a.glb` | 第一人称步枪和角色持枪 |
| `assets/models/pistol.glb` | `blaster-b.glb` | 第一人称手枪 |
| `assets/models/sniper.glb` | `blaster-e.glb` | 第一人称狙击枪 |
| `assets/models/grenade.glb` | `grenade-a.glb` | 投掷物 |
| `assets/models/Textures/colormap.png` | `Textures/colormap.png` | 四个模型共用的外部颜色纹理 |

文件仅重命名，没有修改 GLB 二进制内容。运行时执行旋转、缩放和实例复制。完整校验信息在 `assets/provenance.json`。角色、场景几何、材质配色和合成音效为本项目原创。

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
