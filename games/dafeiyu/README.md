# 大肥鱼

推动棋盘上的词块可以转移操控权、打开通路或改写胜利目标。棋盘上的 `BABA` 对应大肥鱼鲸鱼娘。珊瑚湾大世界串联五个原创关卡。

| 操作 | 键盘 | 手柄 |
| --- | --- | --- |
| 移动、选择关卡 | 方向键、WASD | 左摇杆、十字键 |
| 等待 | 空格 | A |
| 撤销 | Z 或退格 | B |
| 重做 | Y 或 Ctrl+Shift+Z | RB |
| 重开 | R | X |
| 打开或关闭关卡列表 | L | Y |
| 确认、进入地图节点、通关后返回地图 | Enter | A |
| 打开或关闭暂停面板 | M、Esc | Menu |
| 导入文件、导入文件夹 | I、F | 关卡列表中的按钮，可用平台指针模式 |

首页的「新游戏」和「继续游戏」都可选择 3 个存档位。每个存档保存当前关卡、地图解锁与已游玩的内置关卡包进度。覆盖已有存档需要确认。旧版进度迁移到存档 1。通过文件选择器临时导入的关卡包在当前游玩会话中保留进度。

游玩时，右上角依次是撤销、重做、重开和暂停。暂停时可继续当前房间、返回上一级地图或返回首页。试玩可从暂停面板返回编辑器。

在 `Games` 中运行 `npm run dev`，从游戏大厅打开「大肥鱼」，或在开发服务器访问 `/games/dafeiyu/`。构建单个游戏用 `npm run build:target -- game:dafeiyu`。

## 安装本地官方关卡包

用自己的 Steam 安装目录运行以下命令。本地版选择「新游戏」后进入官方主线，也可以从「关卡」中的「切换关卡包」进入 New Adventures、Museum 和珊瑚湾。

```powershell
node games/dafeiyu/levels/install-official.mjs "<Baba Is You 安装目录>/Data/Worlds"
```

脚本复制原始 `.l`、`.ld` 和 `world_data.txt`，并生成关卡目录。官方数据保存在本地，公开预览包从珊瑚湾开始新游戏。开发环境可用 `/games/dafeiyu/?start=coral` 选择珊瑚湾作为新游戏的入口。

## 世界编辑器

从首页进入「编辑器」。选中物件或规则字块后点按棋盘放置。右键擦掉顶层物件，`Z` 撤销，`R` 从当前房间开始试玩。也可以用方向键移动编辑光标，按空格放置。

在地图中添加「新关卡」或「新地图」，再用入口工具把它放到棋盘。用开放路径、隐藏路径和地图起点工具安排游玩顺序。锁定入口会在相邻的通关路径接通后开放。编辑时可看见隐藏路径。试玩使用正式规则引擎，退出试玩回到原来的草稿。

在「地图工具」里可设置凑成一朵花所需的花瓣数。选中已有路径格后，可设置门锁所需的总花瓣、区域花朵、奖励或本地图花瓣，再用「试玩」验证开门流程。

草稿自动存到当前浏览器。「导出」和「导入」使用包含完整世界与子关卡的 JSON 工程文件。导出采用紧凑 UTF-8 编码。工程文件上限为 8 MiB，每张地图最多 128 个入口。超过上限的编辑不会写入撤销历史或自动保存，入口满额后仍能修改已有入口。浏览器存储配额可能更低，出现草稿保存失败提示时可手动导出备份。

## 手动导入关卡

从「关卡」选择「导入文件」，同时选择同名的 `.l`、`.ld`。批量导入时可多选文件，或用「导入关卡包」选择含 `world_data.txt` 的原版关卡包目录。首次游玩从元数据的 `firstlevel` 开始，并进入 `start` 指定的地图。地图使用同一套棋盘规则，额外读取关卡入口、路径和门槛。后续通关回到对应的上级地图，并开放相邻路径和入口。整关变形会返回上一层，并替换进入时使用的关卡入口。

图集覆盖常见物件。其余导入对象会显示带名称的棋盘图块。动态标签按 16 MiB 原始像素预算优先保留规则文字，超出预算的标签共用问号图块，规则计算仍使用原名称。图层可以带不同的空白边距，非空物件必须位于首层棋盘范围内。

本机 Steam 安装的 Baba Is You、Museum、New Adventures 和 debug 共有 600 个 ACHTUNG! 0x0105 关卡对，均通过二进制解码和对象 ID 验证。复杂回合时序、高级规则、地图解锁与特殊事件仍有运行行为差异。Lua 模组执行和原版资源呈现也在当前兼容范围之外。

珊瑚湾关卡由 `node --experimental-strip-types games/dafeiyu/levels/build-builtin.mjs` 生成。 [Baba Is Harbor 格式记录](https://github.com/stared/baba-is-harbor/blob/main/docs/FORMAT.md)

## 素材与验证

原创《珊瑚湾》BGM 循环长度约 46 秒，与按钮、移动、胜利、失败、进关和退关音效分为两份 Ogg 文件。浏览器收到首次有效输入后启用音频。失败音效在失去最后一个可控角色时触发，之后仍可撤销或重开。

主角使用参考用户提供的「照片 1.jpg」制作的四向行走图集，每个方向四帧。图集布局和提示词见 [assets/whale-walk/atlas.json](assets/whale-walk/atlas.json)，图块和背景来源见 [assets/provenance.json](assets/provenance.json)。

开发时用 `npm run dev -- dafeiyu` 加载 `assets/` 下的源图，替换单张 PNG 后刷新页面即可看到结果。发布时，`npm run build:target -- game:dafeiyu` 按 [atlas.config.json](atlas.config.json) 把物件与行走图合成 `assets/atlas.build.png`，图中区域和版本写入游戏 bundle。更新图集里的源图后重新构建即可，生成文件由构建缓存管理。图集输入支持八位、非交错的 RGB/RGBA PNG。

首页和关卡背景在进入对应界面时加载，并保留源图像素到 2560×1440 的范围内。发布版使用对应的 WebP，替换背景 PNG 后，构建会校验配置中的源图 SHA-256，源图有更新时使用 PNG。重新压缩为 WebP 后，可用 `Get-FileHash -Algorithm SHA256` 更新配置中的源图摘要。进入游戏后，160 像素的物件和文字图块与逐帧角色贴图跨关卡复用。角色的四向原始条带保留每帧 320 像素，运行时图集每帧 160 像素。

```powershell
node --experimental-strip-types --test games/test/dafeiyu.test.mjs
npm run build:target -- game:dafeiyu
npm run verify:dafeiyu
node games/dafeiyu/verify-browser.mjs
node games/dafeiyu/verify-save-recovery.mjs
node games/dafeiyu/verify-editor-transition.mjs
```

浏览器验证使用仓库的 Chrome WebGPU runner。通过 `CHROME_PATH` 可指定 Chromium。设置 `DAFEIYU_BABA_WORLD` 为原版安装的 `Data/Worlds/baba` 目录后，浏览器会额外从磁盘导入原版第一关和地图，并回放第一关的解法。安装本地官方关卡包后，设置 `DAFEIYU_OFFICIAL=1` 可追加验证默认启动、官方存档、地图解锁和关卡包切换。

`npm run verify:dafeiyu` 是供具备原生 WebGPU 的验证机器运行的小型冒烟任务，检查缓存 RenderBundle 所属命令缓冲的实际提交及 GPU 完成、GUI、移动、撤销、重做和重开，并注入音频 HTTP 与解码失败，验证后续操作及后台恢复能重新加载失败资源。音效与 BGM 分别缓存成功结果；失败重试间隔至少一秒，不会每次输入都重新下载，也不创建后台重试计时器。自动验证保持静音，不包含人工听感检查。报告在 `artifacts/dafeiyu/smoke/`。

资源预算集中在 `levels/limits.ts`：每个运行中棋盘最多 12,000 个单位，包括地图入口、光标和海岛补充物件；编辑器保留每房间 6,000 个放置物件的限制；规则解析每起点最多 768 个分支。原版容器的 32 图层、每边 256 格及 16 MiB 源文件限制保持不变。解码先统计每层物件，再分配对象；多层累计、运行时生成、地图转换和存档校验使用同一单位上限。超限会明确拒绝加载或撤回本次变化，不会只运行一部分关卡。需要支持更大规模时应配套专用模拟 worker，而非仅调高数字。

`verify-save-recovery.mjs` 在隔离存储中注入读取失败、写入配额不足及关卡 HTTP 503，检查原存档保留、GUI 错误提示，以及重试后恢复棋盘和父地图。结果保存在 `artifacts/dafeiyu/save-recovery/`。读取异常不会清槽，也不会当成空存档自动覆盖；写入失败保留最新快照，后续操作或继续游戏时可重试。叠放的相同规则字块会合并解析并保留高亮来源；规则仍超出计算预算时提示调整字块，保留上一个有效回合，编辑器仍可显示和修改整个棋盘。

`verify-editor-transition.mjs` 编辑草稿后返回首页，人为阻塞关卡读取，逐帧检查新游戏和继续游戏的等待画面，并对比首页背景截图，确保目标棋盘准备完成前不会显示编辑器棋盘或游戏 HUD。还覆盖读取失败、重试恢复和重新进入编辑器试玩，结果保存在 `artifacts/dafeiyu/editor-transition/`。

非海岛棋盘超过 4,096 格时会把静态网格缓存为一张纹理。单页绘制超过组件的指令上限时，额外批次使用独立实例缓冲并保持透明叠放顺序。冒烟测试会导入 127、128、256 三种边长的棋盘、5,600 个已通关入口及 12,000 个未知物件，再切回小关卡检查渲染。存档恢复测试还覆盖方向键重试和 320 至 412 像素宽地图的实际错误文字。

用 `node games/dafeiyu/verify-corpus.mjs "<Baba Is You 安装目录>/Data/Worlds"` 重新扫描原版关卡文件。

用 `node games/dafeiyu/verify-web-corpus.mjs "<Baba Is You 安装目录>/Data/Worlds"` 在 Chromium 中逐关验证。脚本通过关卡菜单打开每一关，并检查 WebGPU 绘制、移动回合、撤销和重开。它与冒烟任务共用 `verification/render-probe.mjs`，识别 RenderBundle 的执行及其所属命令缓冲提交，兼容跨帧复用的批次，并等待 GPU 完成。逐关结果和每个关卡包的截图写入 `artifacts/dafeiyu/web-corpus/`。

用 `node games/dafeiyu/verify-solution-replays.mjs "<Baba Is You 安装目录>/Data/Worlds/baba"` 回归地图入口、首关解锁与 10 个原版解谜场景。报告和截图写入 `artifacts/dafeiyu/solution-audit/`。

进阶关卡回放复用同一脚本。它记录关键规则第一次出现的回合，以及指定棋子的位置和朝向。

```powershell
node games/dafeiyu/verify-solution-replays.mjs "<Baba Is You 安装目录>/Data/Worlds/baba" games/dafeiyu/advanced-solution-cases.json artifacts/dafeiyu/advanced-solution-audit
```
