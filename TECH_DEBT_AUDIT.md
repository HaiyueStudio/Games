# Games 技术债审计 · 大肥鱼

## 2026-12-20 修复与复验

F008–F020 共 13 项均为 **RESOLVED**。下方审计记录保留修复前的复现数据、风险和原建议。此处记录实际实现和验证范围。

| 编号 | 当前状态 | 修复和回归 |
| --- | --- | --- |
| F008、F012 | RESOLVED | 大棋盘使用缓存网格纹理，单页超量时使用独立实例缓冲，再按原顺序回放。动态标签先按 16 MiB 原始像素预算收集唯一键，优先规则文字，剩余标签共用问号。见 `games/dafeiyu/rendering/scene.ts:443`、`games/dafeiyu/rendering/scene-batches.ts:65` 和 `games/dafeiyu/verification/capacity.mjs:15`。该预算不包括纹理填充、临时上传或整机总内存。 |
| F009、F011、F014 | RESOLVED | 下落队列清除被销毁的物件，HAS 只处理实际删除者。同格 SHIFT 按浮动层和方向合并意图，保留首个尝试与最后来源的碰撞预测。取消 384 个移动成员的固定截断。推链每次沿相同方向推进一格，由棋盘边长约束递归深度。见 `games/dafeiyu/rules/game.ts:108`、`:156`、`:287`、`:377` 和 `games/test/dafeiyu.test.mjs:778`。 |
| F010、F013、F020 | RESOLVED | 拒绝第 129 个新增入口，满额仍能替换。编辑和导入共用 8 MiB 上限，导出紧凑 UTF-8，超额编辑保留上一版本和历史。反向切换会按请求方向跳过当前地图。见 `games/dafeiyu/levels/editor.ts:57`、`games/dafeiyu/app/bootstrap.ts:207` 和 `games/test/dafeiyu.test.mjs:144`。浏览器存储空间不足时仍需要导出备份。 |
| F015、F016、F019 | RESOLVED | 拒绝越界非空图层和类型错误的入口字段。特殊关卡链接按坐标和层查找，保留同层首个与末尾非文字候选语义。见 `games/dafeiyu/levels/baba-format.ts:278`、`games/dafeiyu/rules/progress.ts:60`、`games/dafeiyu/rules/game.ts:65` 和 `games/test/dafeiyu.test.mjs:120`、`:817`。 |
| F017、F018 | RESOLVED | 读取失败的槽位可用方向键重试。窄屏把提示放到第二行并收窄进入按钮，测试核对真实读取次数、节点文本与按钮边界。见 `games/dafeiyu/app/bootstrap.ts:345`、`games/dafeiyu/ui/hud.ts:192` 和 `games/dafeiyu/verify-save-recovery.mjs:120`。 |

**验证结果**

- 37 个工作区的类型检查和测试均通过，分别命中 35、34 项缓存。大肥鱼目标重新构建通过，依赖的平台任务命中缓存。专项 Node 测试独立重跑 46 项通过，所加载模块的行覆盖率 94.29%，分支覆盖率 83.15%。
- 本地 596 关全部通过解码和一次等待回合。浏览器中 10 个进阶案例均按主解法通关，控制操作检查 10/10。未逐关全解 596 关。
- Chromium WebGPU 已验证 127²、128²、256² 棋盘，5,600 个已完成入口的跨批绘制，12,000 个不同和重复的未知编码，再回到小棋盘。另通过 320/360/390/412 宽度下的写入失败提示、首页键盘重试、桌面与竖屏编辑器及慢加载转场回归。未使用实体手柄做故障注入。
- 本机 Node 对照 `48b4cd7` 与修复后的规则模块，各运行 5 次。750 个同格传送带等待回合中位数由 780.0 ms 降至 18.4 ms，10,000 个物件加 10,000 条链接的初始化中位数由 3,087.6 ms 降至 33.5 ms。两组均为合成样本，未计入渲染。接近单位上限的极端回合仍可能有主线程延迟。见本机 `artifacts/tech-debt-audit/20261220/fix-bench.log`。

## 2026-12-20 复审

基线为 Games `48b4cd7` 加工作区已有的编辑器切换修复和回归脚本。范围为 `games/dafeiyu/`、对应测试、共享存档与输入接口、实际使用的渲染接口。下文未带前缀的源码路径以 `games/dafeiyu/` 为根。保留其他游戏及上次审计原文。审计完成后按用户要求实施修复，结果见上表。

### 执行摘要

- **大棋盘可加载却画不出来。** Chromium 中 127×127 空棋盘正常，128×128 抛出未捕获的绘制数量异常。见 F008。
- **普通大小的关卡也会算错。** 同一块石头被销毁一次，另一列多下落几格就能额外生成旗子。见 F009。
- **编辑器允许产生无法保存的草稿。** 第 129 个入口会使整份工程失效。有效工程还可能在导出时变得过大，无法重新导入。见 F010、F013。
- **复杂关卡需要按实际工作量限制开销。** 叠放传送带会产生大量重复移动和转向记录，不同的未知图块会各自分配纹理。见 F011、F012。
- **存档恢复还存在操作和显示缺口。** 仅剩读取失败的存档时，方向键会跳过重试入口。360 像素宽的地图把写入失败提示压成一个省略号。见 F016–F018。
- 共 13 项 NEW，5 项 High、7 项 Medium、1 项 Low。上次 F001–F007 保持 **RESOLVED**。F008、F011、F012 补充了原单位上限以外的开销，F017、F018 补充了原存档保护以外的用户交互。

### 架构模型

`main.ts:1` 进入 `app/bootstrap.ts:39` 的 LagoonGame。它管理首页、编辑器、试玩和正式游玩，接收键盘与手柄输入，协调读取、切换、存档和呈现。内置、安装、临时导入和草稿共用 LevelPack，见 `levels/pack.ts:13` 和 `levels/editor.ts:97`。Campaign 维护跨关卡的解锁与变换，Puzzle 负责单个棋盘和撤销历史。回合在更新线程同步计算，见 `app/bootstrap.ts:148`、`app/bootstrap.ts:716` 和 `rules/game.ts:515`。

渲染层按图集页整理指令，缓存 RenderBundle。GUI 单独布局，音频按需解锁。游戏进度由房间栈和战役数据组成，编辑器草稿单独保存。近期编辑器闪屏修复已把正式游戏的显示切换移到目标棋盘准备之后，见 `app/bootstrap.ts:365`、`app/bootstrap.ts:959`。仍需区分三个阶段的成功条件，即数据通过校验、规则可以运行、渲染器能画出这一帧。前两项成功不能证明最后一项。

### 发现表

S 表示局部修正和测试，M 涉及多个函数或模块，L 涉及渲染策略和多类设备验证。严重度综合影响范围、触发难度和恢复成本。合成边界案例不代表本地关卡普遍出现同样问题。

| ID | 类别 | File:Line | 严重度 | 工作量 | 触发与影响 | 建议 |
| --- | --- | --- | --- | --- | --- | --- |
| F008 NEW | 渲染、测试 | `levels/baba-format.ts:242`、`rendering/scene.ts:314`、`:526`、`:531`、`:550–556`、`:755`、`rendering/scene-batches.ts:26`、`:75`、`../test/dafeiyu.test.mjs:117` | High | L | **浏览器复现。** 非海岛空棋盘的背景、遮罩、底框和每格底色都在同页。128² + 3 = 16,387，超过当前扩展每页一次渲染的 16,384 条上限。可进入房间，首帧抛 RangeError。现有 128² 测试只覆盖逻辑与保存。 | 静态底板分块缓存，提交前按页计算指令数。溢出时使用独立缓冲分批，确保前一批数据不被覆盖。 |
| F009 NEW | 规则正确性 | `rules/game.ts:96–102`、`:125`、`:224–225`、`:242`、`:341–348` | High | S | **已复现。** 20×12 有边框棋盘，(2,10) 放 ROCK，规则为 ROCK IS FALL AND WEAK、ROCK HAS FLAG、BABA IS FALL。单独等待生成 1 面旗，另放 (6,5) 的 BABA 后生成 6 面。同一石头已销毁仍在后续下落队列中。 | 每次下落后移除已销毁的参与者，仅对这一次实际删除的单位触发 HAS。 |
| F010 NEW | 编辑器、数据完整性 | `levels/editor.ts:67`、`:226–231`、`app/bootstrap.ts:57`、`:463`、`:564` | High | S | **已复现。** 同一地图 128 个入口可保存，绘制第 129 个返回成功，但整份工程序列化回读后无法通过 isWorldDraft。自动保存和重新导入都需要此校验。撤销后恢复有效。 | 把入口上限放进共享限制，在创建撤销快照前拒绝超量新增，允许在满额时替换已有入口，显示具体原因。 |
| F011 NEW | 规则性能 | `rules/game.ts:126`、`:230–232`、`:265–269`、`:331–338`、`app/bootstrap.ts:716` | High | M | **已测量。** n 个同格同向 SHIFT 在移动和转向阶段分别建立 n(n−1) 个配对。750 个传送带每阶段 561,750 对，一次等待约 588 ms。12,000 个物件上限没有限制配对开销。 | 按格、浮动层和方向整理来源，保留冲突次序和排除自身的语义。先避免生成重复配对，再评估专用模拟 Worker。 |
| F012 NEW | 图像资源、导入 | `levels/baba-format.ts:278–284`、`rendering/scene.ts:32`、`:87–88`、`:116–117`、`:409`、`:431–451`、`rendering/animated-tiles.ts:22–24` | High | M | **已验证输入与分配路径，极值为估算。** 不同未知代码各有标签。已有 16 MiB 阈值会清旧页，却在生成标签后才判断，并保留当前全部标签。110² 输入成功解码 12,000 个不同未知代码，单份 RGBA 像素合计需 1,228,800,000 字节。未实际分配该极值。 | 先按唯一标签键计算字节数，计入文字亮暗版本。超额共用兜底图标或明确拒绝，资源准备成功后再替换场景。 |
| F013 NEW | 工程往返 | `levels/editor.ts:57–78`、`app/bootstrap.ts:550–564` | Medium | M | **已复现。** 根地图加 14 间各 6,000 个 BOX 的合法工程，紧凑 JSON 为 2,941,856 字节。导出加缩进后达 8,487,679 字节，超过重新导入的 8,388,608 字节限制。 | 统一编码与总字节预算，使用紧凑 JSON。对编辑产生的超大项目提前提示并提供可恢复的导出方案。 |
| F014 NEW | 规则正确性 | `rules/game.ts:136–139`、`:161–167`、`:217–225`、`:515–523` | Medium | M | **已复现。** 202×12 棋盘，玩家从 (1,5) 右推，每格叠两枚 ROCK。383 枚可推动，384 枚时末端有空间却无法移动，回合数变为 1 且可撤销。递归保护和撞墙共用 false。 | 用显式栈记录推拉依赖。仍需计算预算时，溢出应中止回合并说明原因，不能触发撞墙或 WEAK。 |
| F015 NEW | 导入、坐标契约 | `levels/baba-format.ts:239–242`、`:269–283`、`rules/properties.ts:30–37` | Medium | S | **二进制复现。** 首层 7×7，第二层 9×9 仅在 (8,0) 放一个 BABA。加载成功后查询 (1,1) 返回了这个越界单位。两个位置在首层宽度下都得到索引 8。 | 在解码器拒绝超出有效棋盘的非空格。若格式允许不同尺寸，明确坐标规范，兼容较小且完全在界内的图层。 |
| F016 NEW | 存档类型契约 | `rules/syntax.ts:6–12`、`rules/progress.ts:56–63`、`app/restore.ts:15–23`、`app/bootstrap.ts:821–824` | Medium | S | **已复现。** 把地图入口 link 改为数字 42，isSlotProgress 仍通过，restoreRooms 成功。进入时调用 toLowerCase 抛 TypeError。marker、state、holder 也缺少类型检查。 | 对存在的可选字段逐项校验，兼容缺字段的旧档。坏档沿用保留原数据和重试路径。 |
| F017 NEW | 键盘、手柄 | `app/bootstrap.ts:186`、`:349–352`、`:359`、`:634–636`、`ui/screens.ts:164–165`、`../gamepad/profiles.ts:19` | Medium | S | **实际按键处理函数隔离复现。** 仅槽 1 读取失败、其他为空时，界面允许重试，方向键却从新游戏直接跳到编辑器。点击继续后移到返回，再按上也选不回失败槽。手柄方向键共用映射，未做硬件实测。 | 首页、槽位页、按钮状态和按键导航共用可选条件，包含 unreadSlots。 |
| F018 NEW | 竖屏 HUD、测试 | `rendering/layout.ts:4–13`、`ui/hud.ts:192–196`、`:258–261`、`:320`、`verify-save-recovery.mjs:103–106` | Medium | S | **Chromium 360×800 复现。** 在珊瑚湾起点模拟写入配额失败。内部有完整错误，实际 status 宽 1 像素，文字仅为「…」。仅验证内部消息会漏报。 | 窄屏错误提示复用暂时隐藏的花瓣区域，必要时分行。检查真实 GUI 文本、矩形和按钮是否重叠。 |
| F019 NEW | 加载性能 | `levels/baba-format.ts:299–303`、`rules/game.ts:64–69` | Medium | S | **合成样本实测。** 每个 level 特殊条目都重新扫描全部单位。10,000 单位无特殊条目初始化约 5.5 ms，加入 10,000 个对应条目后约 1,736 ms。本地 596 关每关这类条目最多 4 个。 | 有相关条目时一次建立坐标索引，保留同层第一个、找不到时取最后一个非文字物件的顺序。 |
| F020 NEW | 编辑器操作 | `levels/editor.ts:147–152`、`app/bootstrap.ts:523` | Low | S | **已复现。** 当前房间 2，目标列表 1、2、3，从 3 按上一项仍为 3。跳过自身时总向前走。 | 按传入方向跳过当前房间，覆盖前后环绕和仅一项可选的情况。 |

### 最先处理的五项

1. **F009，先修重复生成。** 让 walk 返回本轮删除集合，下一次下落只保留存活成员。destroy 根据移除前后的实际差集发出一次 HAS。用不同列、不同高度、不同单位顺序和撤销重做验证始终只有一面旗。
2. **F010，保证编辑后的项目仍能保存。** 把入口容量检查放在 paint 新增分支，和 isWorldDraft 共用常量。测试 127→128、满额修改、拒绝第 129 个、撤销和导入往返。拒绝时不能污染历史或自动保存。
3. **F008，保证已接收的棋盘能呈现。** 先把静态棋盘从逐格命令改为可复用分块，再对包括动态层在内的每页做预算检查。以 127、128、256 三种边长和高密度物件验证实际 GPU 提交、透明叠放和设备恢复。若设备容量不足，须在切换前保留上一画面并提示。
4. **F011，压缩传送带的重复意图。** 先锁定相反方向、浮动层、同格多来源和单个自身的结果，再在遍历格子时生成去重意图。转向独立处理，避免覆盖顺序变化。用操作数量和结果做稳定断言，耗时另作趋势监测。
5. **F012，在创建画布前判断标签容量。** 先生成唯一键清单，区分复用、待生成和可回收项。超限时走有界降级路径。使用只有一个重复编码和大量唯一编码的两组输入，验证分配次数、失败后上个房间和存档不变。

### 快速收益清单

- [x] F009、F010 修复下落重复销毁和入口上限，加入最小回归。
- [x] F015、F016 在进入规则层前拦截越界坐标和错误类型。
- [x] F017、F018 让读取重试可被方向键选中，写入失败能在窄屏读到。
- [x] F019 使用坐标索引替换重复扫描，增加同格多层回归。

### 看似可疑但实际合理

- `app/bootstrap.ts:365`、`:959–978` 将视图切换延迟到目标棋盘就绪。加载期间保留首页能避免把上一个编辑器预览暴露给玩家，不建议提前切模式。
- `rendering/scene-batches.ts:44–58`、`:80–97` 按页准备后按原顺序回放，看似多余，但跨页透明叠放需要保留绘制顺序。修 F008 时应保留这个约束。
- `rules/history.ts:21–48` 对新增和删除额外记录顺序，纯位移只记录差异。顺序参与叠放和规则处理，不应简单改为无序集合。
- `app/bootstrap.ts:253–256` 的后台 flush 捕获异常，`app/autosave.ts:59–65` 保留脏快照，`app/bootstrap.ts:213–218` 处理状态。此次发现的是提示显示和导航问题，原先的写入保护仍然有效。

### 检查范围与证据

- 阅读仓库与游戏说明、工作区脚本、上次审计和当前变更。仓库无独立 docs 或 adr 目录。检查最近 200 条提交及半年统计。排除素材、打包产物，按 TS/MJS 源码与专项测试分别核对体量和改动频次前 20 项。交集包括 bootstrap（1,094 行、5 次）、专项测试（863 行、4 次）、scene（784 行、4 次）及 game（602 行、4 次）。优先提取实际重复的槽位选择策略和容量校验，无需按行数拆文件。
- 覆盖架构、约定一致性、类型契约、测试、依赖配置、性能资源、错误反馈、安全输入与文档。边界问题集中在导入校验和资源用量。README 的二进制容量说明见 `README.md:76`，后续应分别说明可解码范围和可绘制预算。未发现需另立项的依赖配置或密钥问题。未安装 knip、madge、depcheck，未额外下载。
- Node 24.19.0。仓库类型检查、测试各 37 个项目通过，Nx 分别命中 35、34 项缓存。单游戏目标构建通过，2 项均命中缓存。ESLint 专项通过。联网重试 npm audit 返回 0 项已知漏洞。首次沙箱联网失败日志不作为审计结论。
- 单独无缓存执行 37 项 Node 测试，全部通过。已加载的大肥鱼 TS 模块行覆盖 93.22%，分支覆盖 80.42%。未计入未加载的启动器、WebGPU 场景和 GUI。上次 F001–F007 沿用修复状态，核查了当前实现与相关测试，未逐项重演上次所有故障。
- 本地三个关卡包 289 + 115 + 192 = 596 关解码、对象编码、坐标和一次等待回合均通过。最大棋盘面积 700 格，没有未知编码。只对脚本指定的首关额外回放解法，未逐关验证完整通关或 WebGPU 渲染。见 `verify-corpus.mjs:18–35`。
- Chrome 153、D3D11 WebGPU 隔离环境实测 F008、F018。F008 的错误由浏览器捕获，验证器因此按预期报错。F018 注入隔离存储写失败并读取真实 GUI 节点。其余实验主要在 Node 进行，耗时为单机单次样本，不能推算玩家帧率、峰值内存或发生率。未对用户存档执行破坏性操作。
- 本机复核材料位于仓库忽略目录 `artifacts/tech-debt-audit/20261220/`。规则与编辑器见 `probe.log`，存档与初始化见 `limits.log`，异尺寸图层见 `layers.log`，解码与范围见 `corpus.log`、`measure.log`，实际浏览器结果见 `web/observed.json`、`portrait/observed.json`。上述材料仅供本机复核，触发条件和判断标准已列在表中。

### 留给维护者的设计问题

1. 大型社区关卡超过设备预算时，未知物件应先用共享图标并保留查看名称的入口，还是明确提示不支持并保留原棋盘？这决定 F012 的降级方式。
2. 休眠传送带是否还应搬运物件？`rules/game.ts:266` 的搬运阶段和 `:333` 的转向阶段对 SLEEP 处理不同。没有把这项语义差异计入已确认缺陷。
3. 超过本地存储配额的编辑器工程是否允许只导出、不自动保存？文件容量与浏览器实际可用空间不同，F013 的往返限制需要单独定义。

---

# Games 技术债审计 · 星拼图 / HYA

## 2026-12-19 复审

基线为 `01a8dbf` 加工作区的原图与 ShaderLab 改动。审查范围是星拼图的导入、存档、渲染、交互、预览、测试及其构建依赖。以下定位指向修复后的代码。JP01–JP07 沿用上次结论，早先记录和其他游戏的结论保留在后文。

### 执行摘要

- **JP08、JP09** 修复首次导入和恢复时的预算差异，拒绝越界的着色器参数与损坏的预设。新增的三组测试在修改前均能复现问题，见 `artifacts/jigsaw-cr-before.log`。
- **JP10、JP11** 去掉 Worker 的整文件冗余复制。静态玻璃按画面实际变化重绘，融合、折射与动画仍会更新。
- **JP12–JP15** 将编译等待纳入取消和超时范围，修复按下坐标、叠加特效后的参考图和媒体错误提示。
- **JP16** 将构建工具共同使用的 semver 修订至 7.8.6。Lerna 和 Nx 版本保持不变。
- **JP17** 修正极窄封面的零尺寸边界，并更新 HYA 音频与分辨率说明。
- **JP18** 对视频和 HYA 的浏览器验证增加输入完整性检查。

### 架构与审查方法

游戏由 `games/jigsaw-puzzle/main.ts:1` 进入。JigsawGame 负责选择素材、准备新场景和切换所有权。导入、存档恢复和导出使用专用 Worker，分流点在 `games/jigsaw-puzzle/media/hyaImportTask.ts:14`。HYA 的解析注册表决定哪些扩展可进入游戏，运行时注册表决定它们如何绘制。这两个环节都需要认识着色器。

HyaWallpaper 持有一张离屏纹理。普通动画走二维系统，独立 Image 通道直接写目标。WallpaperAtlas 将纹理按切割区域、玻璃位置和内置效果合成，预览按是否叠加额外效果选取原始纹理或图集区域。每帧需检查的是源帧、变换、融合和指针等输入。文件解析、封面回读和存档序列化只应发生在导入或保存阶段。见 `games/jigsaw-puzzle/media/HyaWallpaper.ts:30`、`games/jigsaw-puzzle/rendering/WallpaperAtlas.ts:120`、`games/jigsaw-puzzle/game/JigsawGame.ts:222`。

检查了九个维度。通过根目录及游戏 README、MONOREPO、HYA 文档和包清单核对架构与依赖，查看最近 200 条以内的提交和六个月统计。在 43 个源文件、测试与脚本中按行数和修改次数各取前 20，交集包含 `scripts/verify-gamepad.mjs`、`JigsawGame.ts` 和 `JigsawHud.ts`。统计和历史存入本地 `artifacts/tech-debt-audit/20261219/` 下的 `orientation.json`、`history-200.txt` 与 `history-six-months.txt`。未安装 knip、madge、depcheck，未额外引入分析依赖。

### 发现与处理

表内相对路径以 `games/jigsaw-puzzle/` 为起点，标明仓库根目录的除外。S 表示局部修改，M 表示需要跨模块或浏览器验证。NEW 表示本次新增，RESOLVED 表示已修复。

| ID | 类别 | 文件与行号 | 严重程度 | 工作量 | 触发与影响 | 修复与验证 |
| --- | --- | --- | --- | --- | --- | --- |
| JP08 NEW · RESOLVED | 输入预算 | `save/hya.ts:11`、`media/hyaImportProtocol.ts:8`、`media/hyaSource.ts:12` | Medium | S | 包含 257 个空节点的合法拼图进度外壳能绕过原生文档的 256 节点上限。 | 两条解码路径共享节点、组件和资源限制，保留总组件数复核。见 `../test/jigsaw-hya-import.test.mjs:69`。 |
| JP09 NEW · RESOLVED | 着色器合同 | `media/hyaShader.ts:23`、`media/hyaShader.ts:44` | Medium | S | 浮点参数范围为 0–1 时仍接受 999，预设也可为 null。非法数值会被写进着色器常量。 | 对当前值、初始值、预设使用同一类型与范围检查，限制名称、槽位及步长。见 `../test/jigsaw-hya-import.test.mjs:94`。 |
| JP10 NEW · RESOLVED | 内存与传输 | `media/hyaImportProtocol.ts:11`、`save/hya.ts:31`、`media/hyaImportTask.ts:26` | Medium | S | 已转移的完整文件在解析前又复制一次，导出也复制刚生成的缓冲。 | 完整 ArrayBuffer 直接使用，子视图和共享内存按范围复制。下载 Blob 直接使用转移后的视图，见 `game/JigsawGame.ts:330`。测试验证对象身份与字节边界，见 `../test/jigsaw-hya-import.test.mjs:48`。 |
| JP11 NEW · RESOLVED | 渲染性能 | `rendering/WallpaperAtlas.ts:133`、`rendering/WallpaperAtlas.ts:138` | Medium | M | 没有视频、动画或时间特效的玻璃画面仍按约 30 Hz 提交图集绘制。 | 单独判断时间驱动、源帧、几何与指针。融合进度也参与失效判定。见仓库根目录 `scripts/verify-gamepad.mjs:1729`。 |
| JP12 NEW · RESOLVED | 资源生命周期 | `media/HyaWallpaper.ts:55`、`media/PuzzleShaderPass.ts:49` | Medium | M | 原有 15 秒计时在编译结束后才开始。一直不返回的管线会让加载在退出后仍挂起。 | 计时从初始化等待前开始，取消时结束宿主等待并回收资源，忽略晚到的管线。浏览器模拟挂起，见仓库根目录 `scripts/verify-gamepad.mjs:1968`。 |
| JP13 NEW · RESOLVED | 输入 | `game/JigsawGame.ts:344`、`game/JigsawGame.ts:362`、`game/JigsawGame.ts:382` | Medium | S | 按下前没有移动或按下后立即移动时，按帧采样会记录错误的起点。 | 按下、移动、释放、取消分别同步着色器，拖动时过滤其他触点。测试读取 WGSL 输出的起点与按键状态。 |
| JP14 NEW · RESOLVED | 预览一致性 | `game/JigsawGame.ts:222`、`game/JigsawGame.ts:281` | Medium | S | HYA 上叠加极光等效果后，拼块使用图集，原图仍显示未经处理的纹理。 | 启用附加效果时绑定图集参考区，关闭时恢复原生纹理和完整 UV。见仓库根目录 `scripts/verify-gamepad.mjs:1948`。 |
| JP15 NEW · RESOLVED | 错误反馈 | `game/JigsawGame.ts:145`、`game/JigsawGame.ts:215` | Low | S | 解析 HYA 后会重写 source，后续编译错误会提示图片无效。 | 提前保留素材类型，测试实际通知文字及旧场景资源。 |
| JP16 NEW · RESOLVED | 构建依赖 | 仓库根目录 `package.json:67`、`package-lock.json:7827` | Medium | S | npm 将 [GHSA-rfgr-cjwv-66j6](https://github.com/advisories/GHSA-rfgr-cjwv-66j6) 同时归于 semver 7.8.5、Lerna 和 Nx。风险在构建工具的版本范围解析。 | 覆盖为 7.8.6，锁文件仅变更此包。已检查两个消费者实际加载的版本，复查为 0 项已知漏洞。 |
| JP17 NEW · RESOLVED | 封面与文档 | `media/HyaWallpaper.ts:117`、`README.md:9` | Low | S | 4096×1 缩小为最长边 1400 时短边舍入为 0。README 同时混淆了原生渲染和封面尺寸，漏列内嵌音频。 | 两边至少保留 1 像素，分别说明渲染和保存限制。极端比例为算术边界检查，未评估其游戏可玩性。 |
| JP18 NEW · RESOLVED | 测试可靠性 | 仓库根目录 `scripts/verify-gamepad.mjs:1405`、`scripts/verify-gamepad.mjs:1858`、`scripts/verify-gamepad.mjs:1872` | Medium | S | 一次录制仅写出 110 字节的 WebM 文件头，却通过旧大小检查。另一次下载回读遇到文件不可读，原脚本只等待文件名出现。 | 在绘制前请求帧，等待编码输出并检查真实解码尺寸。HYA 连续两次读取内容相同后生成回读副本，并断言导入无错误。文件不可读的底层原因未确定。 |

### 优先五项与改动轮廓

1. JP08 将解析限制集中到 Worker 协议，进度和原生动画在进入分流前使用相同的数量限制。
2. JP09 用槽位索引查找声明，按声明检查当前值、初始值和每个预设，拒绝无效输入后才允许创建 GPU 对象。
3. JP12 让初始化、编译与资源轮询共享等待预算，退出时让等待结束并清理计时器。
4. JP11 保留每帧的必要变化检测，将没有变化的静态图集拦在写入 uniform 和提交绘制之前。
5. JP10 把精确字节范围的处理集中在传输边界，避免跨层反复复制。

### 快速收益

- [x] JP08、JP09、JP10 统一输入限制和字节范围。
- [x] JP13、JP14 修复点击与参考图的一致性。
- [x] JP16 单独修复构建依赖补丁。
- [x] JP18 在浏览器测试使用媒体前验证文件完整性。

### 看似可疑但合理的设计

- `media/HyaWallpaper.ts:39` 的独立着色器分支跳过二维清屏。把两条路径合并会擦掉 Image 刚画出的结果。
- `media/hyaShader.ts:7` 仅把内嵌的 ShaderLab 工程作为存档的一部分。播放器读取已链接的 WGSL，没有必要在游戏中启动编辑器或重复编译工程描述。
- `rendering/WallpaperAtlas.ts:72` 借用 HYA 纹理。由 HyaWallpaper 统一释放，避免切换拼块时销毁仍在播放的媒体。
- 原生纹理和图集有不同的用途。无额外效果时预览直接采样原生纹理，可以保留图集缩小后丢失的细节，见 `game/JigsawGame.ts:222`。

### 验证范围和待确认事项

- `npm run typecheck` 和 `npm test` 覆盖 37 个项目，测试 1658 项通过，1 项跳过，0 项失败。`npm run build` 完成 35 个游戏和平台。后续精简下载 Blob 的复制后，重新执行拼图工作区类型检查、ESLint、专项测试和 `npm run build:target -- game:jigsaw-puzzle`，均通过。
- Chrome WebGPU 累计 158 项检查通过。原图比例 12 项，玻璃碎裂和融合 44 项，拼图操作 42 项，视频与壁纸 27 项，原生 HYA 17 项，着色器公共样例 11 项，使用本地星系素材另测 5 项。两组着色器用例有重合。静态玻璃在 300 毫秒观察窗内没有多提交图集绘制，移动指针后恢复更新，停下后 180 毫秒内计数再次保持不变。
- 新增的失败路径检查包括无效 WGSL 编译失败后保留当前拼图、退出时结束挂起的编译等待，以及下载后实际重读 HYA。视频用例先验证 160×90 VP8 可解码，再检查播放、暂停、恢复与资源释放。见仓库根目录 `scripts/verify-gamepad.mjs:1838`、`scripts/verify-gamepad.mjs:1872`、`scripts/verify-gamepad.mjs:1966`、`scripts/verify-gamepad.mjs:1980`、`scripts/verify-gamepad.mjs:2012`。
- 依赖审计使用项目锁文件，前后结果分别在本地 `artifacts/jigsaw-cr-audit.json` 和 `artifacts/jigsaw-cr-audit-after.json`。候选引擎继续使用原冻结版本。未据此推断线上部署、未发布引擎或任意第三方着色器的安全性。

专项 Node 测试 35 项通过，缺少私有 4K 云层素材的 1 项跳过。Node 内置覆盖率针对所载入的 media 和 save 代码，行覆盖率 81.95%，分支覆盖率 86.79%。此统计不包含 Chrome 内运行的 WebGPU 路径。见本地 `artifacts/jigsaw-cr-focused-final.log`。本轮未对其他游戏做逐行审查，未修改历史截图基准，未测量设备功耗或进程峰值内存。

维护者后续需要确认，当冻结版本同时公开图像特效与 ShaderLab 播放接口时，是否继续保留单 Image 的限制，还是扩展至多 Buffer 和纹理输入。当前限制明示在 `README.md:6`，本轮未将未支持的格式当作缺陷。

---

## 2026-12-13 审查记录

日期：2026-12-13。审查基线：`2e47de14b9c5d09198425bc4d44fa512de7520d7`；配套 Engine：`a4591c2fbaa2f32246f5dd9d6e3c613d6ee595ba`。

范围是刚提交的星拼图、HYA 导入/存档/渲染、离线转换工具及其发布和验证链路。仓库其余游戏只用于架构和变更热点定位。审查阶段保持产品源码、依赖、预算与生成着色器不变；随后按用户授权开始修复，当前进度见下表。旧《大肥鱼》F001–F007 的 **RESOLVED** 状态及历史原文保留，没有据此声称重新复验了其他游戏。原问题描述和原复现数字以审查基线为准。

## 2026-12-13 修复结果

JP01–JP07 均为 **RESOLVED**。下方保留的 NEW 发现与原始数字属于修复前基线。Engine 修复已提交为 `c897180a92bc653d9edc76df3d4a6869b946e1fe`，并冻结在 [候选配置](config/engine-candidate.json:1)；本机完成身份核验和完整构建。远端部署状态以本提交的 GitHub Actions 记录为准，不从本机结果推定。

| ID | 当前状态 | 修复与验证 |
| --- | --- | --- |
| JP01 | **RESOLVED** | Pages 从 [冻结配置](config/engine-candidate.json:1) 选择完整 Engine SHA，构建、打包并安装公共候选包，再执行 [身份/能力核验](scripts/engine-candidate.mjs:7)。最终 SHA 的干净源码身份与公共导出验证通过：[fix-candidate-identity.log](artifacts/tech-debt-audit/20261213/fix-candidate-identity.log)。工作流策略拒绝移动分支、其他仓库与缺失能力。 |
| JP02 | **RESOLVED** | [整体准入](games/jigsaw-puzzle/media/hyaAdmission.ts:18) 在首次 RTT 分配前限制中间纹理 **256 MiB**、每帧估算模糊采样 **128 × 1024²**；图集保留独立32MP上限。[回归](games/test/jigsaw-hya-import.test.mjs:1) 用共享 audit GPU 验证超额文档拒绝前零纹理/缓冲分配，包含节点效果、遮罩与常规4K素材。预算不代表所有解码、驱动和进程内存的总上限。 |
| JP03 | **RESOLVED** | [静态性判定](games/jigsaw-puzzle/media/hyaAdmission.ts:9) 保守排除节点 effects/composite/扩展中的内嵌轨道。真实浏览器 A/B 在透明度完成后都读到不透明蓝色，带全局效果的节点动画不再被冻结；原素材静态前缀仍有缓存复用。[浏览器用例](scripts/verify-gamepad.mjs:1859) |
| JP04 | **RESOLVED** | [专用 worker](games/jigsaw-puzzle/media/HyaImportClient.ts:32) 处理导入、恢复与导出；[任务](games/jigsaw-puzzle/media/hyaImportTask.ts:9) 返回已解析文档，主线程不再立即解码同一保存字符串。协议/字节/30秒超时/取消/代际/迟到回包覆盖通过。实际浏览器验证上传、刷新恢复、便携导出再导入、损坏文件与 Worker 传输失败保留当前拼图，无同步解析回退。发布目录存在独立 worker。 |
| JP05 | **RESOLVED** | [选择策略](scripts/gamepad-cases.mjs:4) 默认只使用公共用例；私有 motion/clouds 显式 opt-in，缺 SAMPLE 或路径无效时在创建浏览器前给出明确错误。策略回归、实际缺参预检与带本地样本的两种私有用例均通过：[fix-sample-preflight.log](artifacts/tech-debt-audit/20261213/fix-sample-preflight.log)。 |
| JP06 | **RESOLVED** | [来源诊断](scripts/wallpaper-engine/diagnostics.mjs:9) 记录未知、额外、重复粒子组件及未支持角向语义的精确来源路径；`--strict` 使用 `E_WALLPAPER_CONVERSION_LOSS` 拒绝遗漏。严格拒绝与允许近似输出的回归通过；原素材严格转换成功，16项转换、0遗漏、4项明确的还原差异：[fix-conversion.log](artifacts/tech-debt-audit/20261213/fix-conversion.log)。 |
| JP07 | **RESOLVED** | [依赖约束](package.json:66) 更新 minimatch/cross-spawn/tar/fflate 受影响版本，保持当前 Lerna 和候选安装路径。干净安装、Windows全仓工具链验证与官方锁文件 audit **0条已知漏洞**：[fix-games-install.log](artifacts/tech-debt-audit/20261213/fix-games-install.log) · [fix-games-audit.json](artifacts/tech-debt-audit/20261213/fix-games-audit.json)。 |

本轮验证：

- 全仓类型检查通过；37个项目共 **1,651项测试**通过；35个游戏和平台构建通过；预览发布包含全部35个游戏与拼图worker。[类型](artifacts/tech-debt-audit/20261213/fix-games-typecheck.log) · [测试](artifacts/tech-debt-audit/20261213/fix-games-tests.log) · [构建](artifacts/tech-debt-audit/20261213/fix-games-build.log) · [预览](artifacts/tech-debt-audit/20261213/fix-preview.log)
- 最终候选定向回归 **49/49**，门禁/工作流策略 **21/21**。[定向](artifacts/tech-debt-audit/20261213/fix-games-focused-final.log) · [策略](artifacts/tech-debt-audit/20261213/fix-games-policy.log)
- 首次远端 [Pages #112](https://github.com/HaiyueStudio/Games/actions/runs/49100174574) 已通过冻结引擎构建、身份核验、全仓类型和HYA测试，随后暴露既有 Sky Strike 音乐测试对 Native 兄弟源码文件的依赖。工作流补齐该文件的固定SHA稀疏检出，保留原断言；没有构建 Native 或跳过失败用例。工作流策略与原音乐回归 **4/4**：[fix-pages-native-contract.log](artifacts/tech-debt-audit/20261213/fix-pages-native-contract.log)。
- 原生 Chrome/WebGPU 四组 **53项检查**通过：HYA导入/存档/导出/错误28，云和枝条运动7，云副本与残雾12，4K清晰度/放大零纹理分配6。最终离开场景时拼图GPU资源归零。[fix-native-browser.log](artifacts/tech-debt-audit/20261213/fix-native-browser.log)
- 普通图片/视频动态背景、轮廓混色与琉璃碰撞另 **86项检查**通过：[fix-puzzle-browser.log](artifacts/tech-debt-audit/20261213/fix-puzzle-browser.log)。
- 本机64块琉璃/4096×2304持续采样 **31.71秒**：显示帧p99 **16.745ms**，最大16.975ms，**0主线程长任务、0音乐纠正seek、0素材重写**，三次整理产生三次小进度保存；音乐与墙钟相差约45ms。[持续播放](artifacts/gamepad/hya-profile-audit-fixes-glass4k.json)
- 首次13,967,580B素材导入/画面准备为 **2.74秒**，期间UI呈现115帧；仍有378ms的主线程峰值。此测量包含图片/纹理/海报准备，不能与原审计Node同步解析耗时直接比较，也不能从稳态0长任务推导首次导入0卡顿。[首次导入](artifacts/gamepad/hya-import-audit-fixes-glass4k.json)
- 严格转换产物SHA-256仍为 `1457ab69449c659ec711812490e2c588d1a452c4f08be0a8222c60a5541a684e`，现有 clouds 素材保持兼容。云雾仍是明确标注的 authored reconstruction，本轮没有声称与原版Wallpaper Engine像素完全一致。

## 执行摘要（修复前基线）

- **JP01 / High：默认发布链已实际失败。** 已发布 npm 包缺少新 HYA 导出，GitHub Pages 在拼图类型检查时报 TS2305；本机使用本地 Engine 候选包掩盖了这一安装路径。[入口](games/jigsaw-puzzle/media/HyaWallpaper.ts:4) · [依赖](package.json:36) · [CI](.github/workflows/deploy-pages.yml:42)
- **JP02 / High：HYA 准入没有整体效果成本预算。** 合法小文档可在当前 4K 渲染尺寸请求约 1.79 GiB 中间纹理，图集的 32MP 限制覆盖不到这些资源。[准入](games/jigsaw-puzzle/media/hyaSource.ts:7) · [尺寸](games/jigsaw-puzzle/media/HyaWallpaper.ts:26)
- **JP03 / Medium：静态缓存会冻结合法的节点动画。** 原生 A/B 中，1.3 秒时透明度动画应显示蓝色，增加强度为零的全局对比度后仍为黑色。[判定](games/jigsaw-puzzle/media/HyaWallpaper.ts:40)
- **JP04 / Medium：大素材导入重复同步解析。** 13,967,580 B 素材的两段同步路径，在本机 Node 三次样本中累计约 3.5–4.1 秒；这不是浏览器帧时间测量。[导入](games/jigsaw-puzzle/save/hya.ts:26) · [再次读取](games/jigsaw-puzzle/media/hyaSource.ts:28)
- **JP05 / Medium：通用验证入口依赖私有素材。** 不设置 `JIGSAW_HYA_SAMPLE` 时，新增 motion/clouds 用例在启动浏览器后读取 undefined 并崩溃。[读取](scripts/verify-gamepad.mjs:1908)
- **JP06 / Medium：转换报告漏记未支持的粒子语义。** 两个 emitter 和 oscillate-alpha 输入仅输出第一个 emitter，且 `omitted=[]`。[选择](scripts/wallpaper-engine/convert.mjs:34) · [报告](scripts/wallpaper-engine/convert.mjs:139)
- **JP07 / Medium：保留的依赖风险需要单独清理。** 官方 npm audit 对锁文件报告 24 个受影响依赖条目，包含工具链 Critical 告警；这些版本并非本提交新增，尚未证明从网页输入可利用。[锁文件](package-lock.json:4553)
- Engine 另有特效重新加入失败、慢帧粒子丢时间等已复现问题，见 [Engine 本轮报告](../Engine/TECH_DEBT_AUDIT.md)。

## 架构模型与定位方法

Games 是 manifest 驱动的产品场景仓库：每个游戏拥有规则、交互与表现适配，平台层统一挂载、输入、暂停、存档与返回。星拼图由 `JigsawGame` 编排纯规则、原生 GUI、`WallpaperAtlas` 和 Engine 保存服务；不可变媒体与小进度引用分开持久化。HYA 使用一个独立 RTT 场景，先绘制源图及内容特效，再叠加粒子，最后处理合成特效；所有拼图块借用同一帧图像。[编排](games/jigsaw-puzzle/game/JigsawGame.ts:1) · [HYA 场景](games/jigsaw-puzzle/media/HyaWallpaper.ts:30) · [存档](games/jigsaw-puzzle/save/JigsawSave.ts:1)

Engine、animation-spec 和 shader-language 是互不依赖的基础层，Extensions 通过公共包入口解释 HYA；Games 的转换器在离线阶段读取来源格式，不执行来源脚本。这个分层与 README 一致。当前主要风险位于宿主准入、静态性承诺、持久化表示与运行时表示的转换，以及本地开发包到发布环境的衔接。[源码边界](../Engine/config/architecture-boundaries.json:1) · [转换入口](scripts/wallpaper-engine/convert.mjs:13)

已读取最近 200 条提交及近六个月 `git log --stat`，并计算前 20 个最大代码文件和前 20 个变更最多的文件。统计为 1,180 个跟踪代码文件、125,640 行，包含测试与工具；排序排除生成目录。两份名单交集包含 `scripts/verify-gamepad.mjs`（2,036 行、15 次变更）、EntanglementPathGame、Valley model 与 sky-native fixture；后三者未扩大为本轮功能审查。完整名单和历史在 [orientation.json](artifacts/tech-debt-audit/20261213/orientation.json)、[200 条历史](artifacts/tech-debt-audit/20261213/history-200.txt)、[六个月历史](artifacts/tech-debt-audit/20261213/history-six-months.txt)。行数本身没有作为缺陷。

## 发现表（原始问题；当前状态见上表）

S/M/L 表示局部、跨几个职责、较大调整的相对工作量，不是工期承诺。

| ID | Category | File:Line | Severity | Effort | Description | Recommendation |
| --- | --- | --- | --- | --- | --- | --- |
| **JP01 NEW** | 依赖合同 / 发布 / 测试 | [HyaWallpaper:4](games/jigsaw-puzzle/media/HyaWallpaper.ts:4)；[hyaSource:1](games/jigsaw-puzzle/media/hyaSource.ts:1)；[package:36](package.json:36)；[CI:30](.github/workflows/deploy-pages.yml:30)、[CI:42](.github/workflows/deploy-pages.yml:42) | High | M | 真实提交的 [Pages run 111](https://github.com/HaiyueStudio/Games/actions/runs/49091526930) 安装成功，但新 HYA constants 和 `HyaImageEffectsSystem` 四处 TS2305，部署被跳过。CI 使用发布包和 Engine master 测试 helper，本机使用开发分支候选包，两种身份不一致。 | 先交付包含新导出的正式依赖并更新锁文件；开发期间也可让 CI 从明确 Engine SHA 构建、打包、安装公共候选包。保留 npm 发布包的干净安装检查，禁止用私有源码路径修补消费者。 |
| **JP02 NEW** | 性能 / 导入预算 / 资源 | [hyaSource:7](games/jigsaw-puzzle/media/hyaSource.ts:7)、[14](games/jigsaw-puzzle/media/hyaSource.ts:14)；[HyaWallpaper:26](games/jigsaw-puzzle/media/HyaWallpaper.ts:26)；[Engine 分配](../Engine/engine/src/postprocess/ImageEffectPass.ts:73) | High | M | 格式允许每阶段 8 个 radius128/downsample1 效果；共享 audit GPU 的真实 prepare 路径统计 4K 下 67 张纹理、1,925,185,600 B，尚未计图集、深度和媒体。输入字节/节点/粒子上限不能约束此开销。未执行极端真实 GPU 负载。 | 在创建场景前估算整体中间纹理字节及模糊工作量，按宿主预算明确拒绝或选择质量档。后续可复用顺序效果的临时纹理；维护录制/提交生命周期。 |
| **JP03 NEW** | 正确性 / 缓存合同 | [HyaWallpaper:40](games/jigsaw-puzzle/media/HyaWallpaper.ts:40) | Medium | S | 静态判定只看顶层 tracks、节点时间和 sprite uvRectTrack，漏掉节点 effects/composite 内嵌轨道。64×64 sprite 的 opacityTrack A/B 在约 1.3 秒分别读到蓝色与黑色，缓存组 cachedFrames=42，无浏览器错误。 | 先保守排除带 effects/composite 的节点，再按需要建立统一静态性分析。补节点透明度、颜色和遮罩轨道的原生像素回归。 |
| **JP04 NEW** | 主线程性能 / 表示转换 | [save/hya:26](games/jigsaw-puzzle/save/hya.ts:26)、[28](games/jigsaw-puzzle/save/hya.ts:28)；[hyaSource:23](games/jigsaw-puzzle/media/hyaSource.ts:23)、[28](games/jigsaw-puzzle/media/hyaSource.ts:28)；[HyaWallpaper:26](games/jigsaw-puzzle/media/HyaWallpaper.ts:26) | Medium | M | 导入先 decode，再为保存表示重新验证/编码 base64，构造场景又 atob、逐字节复制并解析。现有约 14MB 素材：单次 parse 705–785ms，decodeImport 1,616–1,633ms，随后 savedRead 1,902–2,468ms。来源是 Node24 三样本，不能解释为浏览器 FPS。 | 一次验证后传递已解析文档与原始字节，避免立即从持久化字符串重建运行时对象。剩余重工作使用有界专用 worker 和取消/代际协议；保存编码按需执行。 |
| **JP05 NEW** | 验证可复现性 / 配置 | [run 过滤:61](scripts/verify-gamepad.mjs:61)；[motion:1908](scripts/verify-gamepad.mjs:1908)；[clouds:1935](scripts/verify-gamepad.mjs:1935) | Medium | S | `GAMEPAD_CASE=jigsaw-hya-motion` 且缺少素材环境变量时，真实运行报 `ERR_INVALID_ARG_TYPE: path ... Received undefined`。默认未选择 case 时也会依次进入这些用例；私有 Workshop 文件未随仓库提供。 | 将私有素材用例归入明确的手动/私有语料层；显式选择却缺少参数时在浏览器启动前给出可操作错误。公共默认层保留自包含 fixture，不静默跳过被明确请求的检查。 |
| **JP06 NEW** | 转换保真 / 诊断合同 | [emit:31](scripts/wallpaper-engine/convert.mjs:31)、[34](scripts/wallpaper-engine/convert.mjs:34)、[97](scripts/wallpaper-engine/convert.mjs:97)、[139](scripts/wallpaper-engine/convert.mjs:139) | Medium | S–M | 合成合法粒子预设含两个 emitter（rate1/rate2）及 oscillate-alpha：输出仅 rate1、没有透明度曲线，报告仍 omitted=[] / approximate-native-reconstruction。对当前单一示例的成功覆盖不足以保证转换报告完整。 | 对 emitter、initializer、operator、renderer 等来源集合建立识别清单；逐项标注未知/无法降低的语义及路径。可提供严格模式在损失时拒绝，近似模式保留输出和明确报告。 |
| **JP07 NEW · 既有版本** | 依赖 / 安全卫生 | [cross-spawn:4553](package-lock.json:4553)；[fflate:5101](package-lock.json:5101)；[tar:8158](package-lock.json:8158) | Medium | M | 官方 npm audit：1 Critical、2 High、1 Moderate、20 Low，按受影响依赖条目计数。cross-spawn7.0.6、tar7.5.22 在工具链，fflate0.8.2 在生产依赖图。尚未证明本游戏有相应可达攻击入口，且本提交未更改这些版本。 | 按根因升级和检查锁文件，分别验证 Windows 工具链与实际 ZIP 调用路径。审查 audit 建议的 Lerna 版本变更后再实施，更新后复跑类型、构建与安装验证。 |

## 原优先五项与改动轮廓（保留审查建议）

1. **JP01：补齐发布依赖身份。** 以同一个已审核 Engine SHA/包版本驱动开发与 CI；在干净目录执行 `npm ci → typecheck → test → build`。开发候选通过现有 `pack:candidates` / `deps:local --engine-only` 安装，三个基础包与控制器别名分别核验，避免漂移到私有源码导入。
2. **JP02：加入效果成本准入。** `parse/validate → 按实际 RTT 尺寸估算纹理和采样量 → 对照宿主预算 → 分配`；用 audit device 验证超预算文件在第一次 GPU 分配前拒绝，并验证常用 4K 素材仍通过。
3. **JP03：修正静态性承诺。** 第一阶段对有节点 effects/composite 的文档返回 `staticInput=false`；原始无轨道背景仍可缓存。回归比较动画结束后的真实像素，而非只检查 draws/time。
4. **JP04：分离运行时与保存表示。** 导入结果携带 `{sourceBytes, parsedDocument}`，HyaWallpaper 使用已验证的对象；生成 data URL 不应成为立即再次解码的中间步骤。对约 14MB 文件记录解析次数、主线程任务和峰值内存。
5. **JP05：让验证入口明确可用条件。** 公共 fixture 用例默认运行，来源素材用例显式 opt-in；参数缺失时先校验再创建浏览器。将这段 discovery/参数校验抽成可直接 Node 测试的函数。

## Quick wins

- [x] JP03 实现：保守关闭有内嵌轨道节点的静态缓存；最终原生像素回归待统一复验。
- [x] JP05 实现：私有用例前置参数校验与用例发现已独立；最终入口回归待统一复验。
- [x] JP06 实现：多 emitter 和未识别 operator 已有明确诊断及稳定来源路径；最终转换报告待统一复验。
- [ ] 跨仓低成本优化：粒子实例打包取消逐粒子临时 subarray view，见 Engine HY08；先量分配量，再评价帧时间。

## 看起来可疑但实际上合理

- **媒体与进度分档是有意的。** 新媒体先提交，进度引用成功后再清旧媒体；它避免每次移动重写数十 MB。[JigsawSave](games/jigsaw-puzzle/save/JigsawSave.ts:1)
- **flush 的 catch 没有单独判成丢档。** 游戏通过 onStatus 显示错误，失败保留旧提交，后续操作会重试；只看 catch 不足以判断数据损坏。[JigsawSave](games/jigsaw-puzzle/save/JigsawSave.ts:1)
- **共享原生纹理和独立低分辨率遮罩符合所有权与成本目标。** Atlas 借用 HYA texture，像素区域对齐与 mask UV 分开；没有证据要求改成每块独立播放场景。[WallpaperAtlas](games/jigsaw-puzzle/rendering/WallpaperAtlas.ts:29)
- **云雾采用现有粒子生命周期是合理降低。** 专用 profile 绑定 artwork hash，并明确标记 authored reconstruction；没有把自制云影宣称为原版 shader 的逐像素移植。[cloud-motion](scripts/wallpaper-engine/cloud-motion.mjs:7)
- **未把大文件行数或独立基础层的验证重复直接当作架构问题。** 当前重点是实际失败路径和可复现成本。

## 审查时的检查结果与边界（保留历史证据）

- 本轮拼图类型检查通过，Games 定向测试 **22/22** 通过；原生 Chrome/WebGPU 的透明度动画 A/B 复现 JP03。现有测试通过没有覆盖这些新反例。[测试日志](artifacts/tech-debt-audit/20261213/focused-tests.log) · [类型检查](artifacts/tech-debt-audit/20261213/typecheck.log) · [像素证据](artifacts/tech-debt-audit/20261213/agent-games/cache-result.json)
- 真实 CI failure 来自 GitHub Actions 官方日志，已保存 [本地原文](artifacts/tech-debt-audit/20261213/ci-build-failure.log)。导入测量见 [parse-result](artifacts/tech-debt-audit/20261213/agent-games/parse-result.json)，缺参失败见 [missing-sample](artifacts/tech-debt-audit/20261213/missing-sample.log)，转换反例见 [converter-observations](artifacts/tech-debt-audit/20261213/converter-observations.json)。
- 效果内存统计使用 Engine 共享 audit GPU，未触发真实 GPU 极端压力。[分配描述统计](../Engine/artifacts/tech-debt-audit/20261213/agent-effects/observations.json)
- 官方 npm audit 使用已提交锁文件，报告见 [npm-audit.json](artifacts/tech-debt-audit/20261213/npm-audit.json)。锁文件 blob `4e90195cd27c10b083455e2ed3ae3bf93c7c957c` 与远端审查提交一致，审计没有更改依赖。
- 核对了架构、契约、测试、依赖、性能、资源、错误处理、安全卫生与文档。没有确认新的源码层循环依赖或来源脚本执行路径。项目未配置统一覆盖率，本轮没有生成覆盖率百分比。knip/madge/depcheck 未安装，未临时安装扫描器；使用 rg、TypeScript、既有边界检查和行为探针。
- [cross-spawn 官方公告](https://github.com/advisories/GHSA-w3gc-668g-rf8f) 的适用条件包含 Windows 命令形式与不可信参数；[fflate 官方公告](https://github.com/advisories/GHSA-px8p-9vwx-vf98) 涉及 malformed ZIP64 的 unzipSync。这里只确认锁版本受影响，不推断网页已存在代码执行入口。

## 已确定约束与剩余验证边界

- 本轮选择以 config/engine-candidate.json 冻结开发候选，正式包发布后仍需显式迁移回正式版本；最终修复 SHA 和 Pages run 尚待主代理记录。
- 当前宿主采用 256 MiB 原生中间纹理、128 × 1024² 估算模糊采样与 32MP 图集三项独立约束；它们不构成对所有显卡、解码媒体或进程内存的统一性能保证。后续设备分档需另有实际测量。
- GPU 设备丢失后应原位恢复 HYA，还是从已提交存档重建游戏？当前 RTT/Atlas 持有设备对象，需要针对选定策略补一次原生故障恢复测试；本轮没有将未复现的设备丢失路径列为确定故障。[RttEngine](../Engine/engine/src/rtt/RttEngine.ts:142) · [HyaWallpaper](games/jigsaw-puzzle/media/HyaWallpaper.ts:30)

---

# 《大肥鱼》技术债审计（保留的历史记录）

日期：2026-11-24。基线：`96447c41ed2ab71dde610262a78b6f976581159f`。

范围：`games/dafeiyu/`、其测试、直接依赖的共享存档接口及构建验证入口。按本次对话审查游戏，不代表整个 Games 仓库的审计。2026-11-24 的审计未修改产品代码；2026-11-25 按用户要求完成下列修复。工作区已有的 `whale-maker` 改动未作处理。

## 2026-11-25 修复状态

| ID | 状态 | 实现与复验 |
|---|---|---|
| F001 | **RESOLVED** | `games/save/SingleSlotGameSave.ts:35` 在读取异常时保留数据并拒绝加载，`:55` 阻止未读成功的槽被默认棋盘覆盖；成功重读或显式清槽后才解锁写入。故障读取、无效数据、恢复和显式清理回归见 `games/test/single-slot-save.test.mjs:112`。拼图旧清槽测试同步改为显式重置策略。 |
| F002 | **RESOLVED** | `games/dafeiyu/app/restore.ts:9` 完整准备保存的房间栈，缺失关卡、尺寸不兼容或请求失败时拒绝恢复；`app/bootstrap.ts:942` 不再打开初始关卡覆盖原档。关卡包缺失也拒绝默认回退。嵌套房间与父地图失败/重试回归见 `games/test/dafeiyu.test.mjs:241`。 |
| F003 | **RESOLVED** | `games/dafeiyu/app/autosave.ts:32` 的 flush 暴露失败，`:59` 保留最新脏快照；显式重试或后续编辑可继续保存，持续失败不会后台忙循环。`app/bootstrap.ts:206` 显示持久化错误，`:219` 保留未读槽重试入口。相关回归见 `games/test/dafeiyu.test.mjs:192`。 |
| F004 | **RESOLVED** | `games/dafeiyu/rules/syntax.ts:108` 合并同格同义字块并保留来源 ID，`:130` 在真实预算溢出时抛出明确错误，拒绝部分语义。`rules/game.ts:506` 在提交棋盘和历史前验证规则；运行时显示提示，编辑器保留全棋盘预览以便修正。顺序、高亮来源、溢出及历史不变性回归见 `games/test/dafeiyu.test.mjs:788`。 |
| F005 | **RESOLVED** | `games/dafeiyu/verification/render-probe.mjs:2` 识别缓存 bundle 执行，并关联到实际提交的场景命令缓冲；等待 GPU 完成，排除单纯编码及无关提交。逐关脚本共用此探针，并等待转场完成。新增 `npm run verify:dafeiyu` 小型原生 WebGPU 冒烟任务和探针单元回归。正式 CI 接入此浏览器任务仍需具备相应 GPU 的执行环境；普通 Node 测试不能替代它。 |
| F006 | **RESOLVED** | `games/dafeiyu/levels/limits.ts:2` 统一单位上限 12,000、编辑器放置上限 6,000 和解析预算；解码逐层预统计，在分配物件对象前拒绝超限。初始单位、地图标记/光标、海岛、运行时生成、地图转换和存档共用单位预算。超限回合不提交，地图替换可回滚，不缓存部分转换。边界值、微小压缩输入、多层累计、运行时及地图转换回归通过。原容器格式未变；超预算社区关卡明确拒绝运行，更大规模模拟 worker 不在当前容量契约内。 |
| F007 | **RESOLVED** | `games/dafeiyu/audio/retry-asset.ts:2` 对音效和 BGM 分别保留成功状态、合并在途任务；失败后至少间隔一秒，在后续手势或恢复时重新请求/解码，不做后台忙重试。销毁时中止资源请求并抑制迟到结果。真实音频资源验证 HTTP 503 → 重试、无效音频 → 重试、成功 BGM 不重复加载及拆卸释放。 |

此前高优先级修复阶段：专项单元测试 39/39 通过；全仓库 `npm run typecheck`（36/36，无缓存）、`npm test`（36/36，24 项缓存）、`npm run build`（35/35，2 项缓存）均通过，游戏独立 `npm run build:target -- game:dafeiyu` 也通过。真实 Chromium/WebGPU 故障注入覆盖关卡 HTTP 503、写入配额不足、启动及重复读取失败、GUI 提示和继续游戏重试，见 `games/dafeiyu/verify-save-recovery.mjs` 与 `artifacts/dafeiyu/save-recovery/result.json`。原有 `verify-home-editor.mjs` 的桌面和竖屏场景也通过，包括三个存档、手柄、编辑器与嵌套地图返回。该阶段日志见 `artifacts/dafeiyu/high-priority-typecheck.log`、`high-priority-test.log`、`high-priority-build-all.log`。

本轮剩余项复验：游戏单元测试 **37/37** 通过，覆盖探针、重试节流、成功缓存、销毁、压缩输入、多层累计、容量边界、溢出回合和地图转换回滚。ESLint 及所改文件差异空白检查通过。全仓库类型检查 **36/36**（20 项缓存）、测试 **36/36**（9 项缓存）通过，见 `artifacts/dafeiyu/remaining-typecheck-final.log`、`remaining-test-final.log`。首次测试出现的两条《鲸鱼制造》失败，在单独及整仓重跑中通过；本轮未修改对应代码。构建期间还检测到工作区依赖安装并发变化，一次构建因 Nx 模块短暂缺失中断，原始记录保留在 `remaining-build-final.log`，未覆盖依赖升级改动。

真实原生 WebGPU 冒烟通过：203 次已提交的场景 bundle，直接场景 draw 为 0，证明已适配缓存渲染路径；音效经历 HTTP 和解码失败后第 3 次成功，BGM 第 2 次成功且只启动一次。见 `artifacts/dafeiyu/smoke/result.json`。当前代码的桌面/竖屏编辑器、三个存档和手柄回归通过，见 `artifacts/dafeiyu/remaining-workshop.log`。

官方关卡 **596/596 通过 Web 逐关检查**，GPU 及浏览器未分类错误均为 0，覆盖导入、打开、实际场景提交、移动、撤销和重开，见 `artifacts/dafeiyu/web-corpus/results.json`。Node 解码及一个等待回合也全部通过，见 `artifacts/dafeiyu/remaining-corpus-final.log`。十个复杂关卡按 `advanced-solution-cases.json` 在 Node 中回放，均通关并观察到要求的规则，撤销、重做和重开一致，见 `artifacts/dafeiyu/remaining-solutions-final.log`。Web 全量检查只对原版首关额外回放解法，不代表 596 关均验证了完整解法；音频自动验证保持静音，不包含人工听感检查。

最终全仓库构建 **35/35 通过，无缓存**，见 `artifacts/dafeiyu/remaining-build-stable.log`。为复验并行构建及此前的超时，使用仓库支持的执行参数 `GAME_WORKSPACE_CONCURRENCY=2`、`GAME_BUILD_TIMEOUT_MS=120000`，未修改构建默认配置或依赖版本。依赖安装恢复后，未再出现 Nx 模块缺失。

以下保留原审计证据和建议，历史行号以审计基线为准；当前处理状态以上表为准。

## 执行摘要

- **F001 / High：存档读取异常会触发删除。** 读取失败被直接解释为损坏，临时后端故障也会进入清槽路径，影响共享存档接口。见 `games/save/SingleSlotGameSave.ts:40`。
- **F002 / High：继续游戏时，关卡请求失败会回退并覆盖棋盘进度。** 存档本身可以完全有效；任一父地图或当前关卡读取失败后，会打开初始关卡并自动保存。见 `games/dafeiyu/app/bootstrap.ts:871`、`:882`、`:893`、`:930`。
- **F003 / High：自动保存写入失败后丢失待保存快照。** 再次 `flush()` 不会重试，三个游戏存档也未接入失败提示。见 `games/dafeiyu/app/autosave.ts:43`、`games/dafeiyu/app/bootstrap.ts:45`。
- **F004 / High：规则分支预算会静默改变游戏语义。** 22 个合法叠放字块即可让同一棋盘随单位排列顺序产生不同规则；尚未证明现有官方关卡初始状态受影响。见 `games/dafeiyu/rules/syntax.ts:120`。
- **F005 / Medium：Web 全关卡验证脚本已跟渲染实现脱节。** 正常提交 RenderBundle 的画面仍被判断为绘制超时。见 `games/dafeiyu/verify-web-corpus.mjs:40`、`games/dafeiyu/rendering/scene.ts:760`。
- **F006 / Medium：导入资源预算与同步运行能力不匹配。** 单位总数无统一限制，格式上限可容纳约 210 万单位；实测 65,536 单位的简单等待回合耗时约 188 ms，仅为本机 Node 单次测量。见 `games/dafeiyu/levels/baba-format.ts:227`、`:239`、`:273`。
- **F007 / Medium：音频首次加载失败后整次会话不再重试。** 网络恢复、重新操作及切后台恢复均无法恢复对应音频。见 `games/dafeiyu/audio/LagoonAudio.ts:61`、`:109`。
- 建议先修复三条存档异常路径，再修规则解析与浏览器验证；性能优化先落实可执行的导入预算。没有发现需要整体重写的依据。

## 架构模型

`main.ts` 将启动交给 `app/bootstrap.ts`，后者协调首页、三个存档、编辑器、运行验证、父地图堆栈、输入、音频和转场。`levels` 解码原版二进制关卡与侧车元数据，并将内置、官方及编辑器项目转换为统一 `LevelPack`。`rules` 提供确定性规则解析、属性查询、回合推进、增量撤销和地图解锁；地图与普通关卡共享规则运行模型。入口和编排见 `games/dafeiyu/main.ts:1`、`app/bootstrap.ts:98`、`:191`、`:856`；运行核心见 `rules/game.ts:44`、`:67`、`:499`。

表现层由 `rendering/scene.ts` 的二维精灵渲染、`rendering/portal.ts` 的切换效果，以及 `ui/hud.ts`、`ui/screens.ts` 的引擎 GUI 组成。静态场景与绘制批次缓存减少重复工作，RenderBundle 保留透明素材顺序。存档经过共享 `SingleSlotGameSave` 和引擎保存服务，游戏侧 `LatestAutosave` 合并连续快照。核心边界已经存在；当前高风险集中在边界失败时仍继续提交状态，以及解析预算溢出时返回部分结果。见 `rendering/scene-batches.ts:42`、`:56`、`:80`，`app/autosave.ts:16`，`games/save/SingleSlotGameSave.ts:23`。

## 发现表

等级表示影响；工作量 S 为局部修改，M 为跨若干函数并补充行为回归，L 为较大结构调整，不作为工期承诺。

| ID | Category | File:Line | Severity | Effort | Description | Recommendation |
|---|---|---|---|---|---|---|
| F001 | 错误处理、数据完整性 | `games/save/SingleSlotGameSave.ts:40`、`:43` | High | S | **已复现。** 任意加载异常都会调用删除，再返回 `null`。注入临时读取错误后，删除被调用一次；代码未区分后端不可用、版本不兼容和确实损坏。 | 默认保留数据；返回可重试失败，明确分类错误。只有确认无效且符合既定策略的数据才允许隔离或清理。 |
| F002 | 状态恢复、架构边界 | `games/dafeiyu/app/bootstrap.ts:871`、`:882`、`:893`、`:930` | High | M | **已复现回退路径，覆盖后果由保存调用确认。** 有效存档恢复时，任一关卡请求失败即落入初始关卡；`open()` 成功后保存新房间堆栈和初始棋盘。已通过关卡集合未必丢失，但未完成棋盘及所在地图栈会被替换。 | 区分没有存档与恢复失败；后者保留原档并回到可重试状态，禁止写入默认进度。关卡 ID 消失的迁移另行处理。 |
| F003 | 自动保存、可观察性 | `games/dafeiyu/app/autosave.ts:43`、`:45`、`:29`；`app/bootstrap.ts:45`、`:211` | High | M | **已复现。** 写入前清掉 `pending`，失败被吞掉；两次 `flush()` 均成功返回且只写一次。内存中的存档已更新，游戏槽没有 `onStatus` 提示，玩家无法知道最新进度尚未落盘。 | 保留最新脏快照，暴露保存失败和持久化状态；后续操作或有限退避可重试。避免把失败快照立即重新喂入无限循环。 |
| F004 | 规则契约、正确性、测试 | `games/dafeiyu/rules/syntax.ts:99`、`:118`、`:120`、`:133`、`:151` | High | M | **已复现。** 同格相同字块重复展开，共享的 768 分支预算静默截断后续规则；合法 22 单位棋盘正序只产生 BABA 规则，逆序只产生 ROCK 规则。 | 合并同格同义词并合并来源 ID，复用等价解析状态；对仍超预算的输入明确返回复杂度错误，不能当作完整规则。补充顺序不变性回归。 |
| F005 | 浏览器验证、实现漂移 | `games/dafeiyu/verify-web-corpus.mjs:40`、`:51`、`:61`；`rendering/scene.ts:760`；`rendering/scene-batches.ts:91` | Medium | S | **真实浏览器已复现。** 探针只监听 RenderPass 的直接 `draw()`；游戏改成 `executeBundles()` 后计数一直为零，首关就超时。现有部署检查也未执行这条浏览器路径，见 `.github/workflows/deploy-pages.yml:46`。 | 检查本场景 bundle 的实际执行及对应帧提交，保留 GPU 错误检查与画面冒烟验证；增加小型 WebGPU 冒烟任务，让渲染接口变化能及时暴露。 |
| F006 | 性能、导入契约 | `games/dafeiyu/levels/baba-format.ts:211`、`:227`、`:239`、`:273`；`rules/game.ts:45`、`:72`、`:77`、`:502`；`rules/progress.ts:50` | Medium | M | **可重复的边界风险。** 32 层、每层 256² 格可分配 2,097,152 个单位。124 字节的有效关卡已展开为 16,384 单位；回合会在主线程复制并处理全部单位。现有 12,000 上限仅覆盖生成单位和进度验证，未覆盖初始导入。 | 统一文档化的单位、规则解析和展开预算，在大量对象分配前检查。若必须支持更大社区关卡，再将计算移入专用 worker 并给出明确容量状态。 |
| F007 | 资源恢复、错误处理 | `games/dafeiyu/audio/LagoonAudio.ts:61`、`:100`、`:109`、`:114`、`:137` | Medium | S | **隔离网络故障已复现。** 首次请求或解码失败被捕获为正常任务完成；首次 effects Promise 和两项 job 永久缓存，恢复网络后仍各只请求一次。 | 只缓存成功状态；失败后清除 job，并为 effects 重建读取请求。后续用户手势或恢复时有限重试，保留已安装成功的资源。 |

## 最值得先修的五项

### 1. F001：停止把读取异常直接转换为删除

调整 `games/save/SingleSlotGameSave.ts:34` 的加载契约：`missing / loaded / unavailable / invalid` 明确区分，或至少让非确定性错误向上传播。先移除通用 `catch` 中的自动删除；不要把错误返回为“没有存档”，否则调用端仍可能新建并覆盖。损坏数据的备份、隔离和版本迁移需有明确策略。

回归场景：后端第一次读取抛错、第二次成功；期间不得调用删除，第二次仍能读到原数据。现有 `games/test/single-slot-save.test.mjs:90` 覆盖写入错误后的新写入恢复，未覆盖这一读取失败路径。

### 2. F002：让恢复流程成功后再提交游戏状态

将 `games/dafeiyu/app/bootstrap.ts:863` 的恢复路径改成完整的准备与提交两步：先读取所有父地图和当前关卡，在局部变量中创建 Puzzle；全部成功后再 `show()` 和保存。读取错误向 `beginSlot()` 已有失败处理传播，见 `app/bootstrap.ts:350`；保留原 `profile` 及持久化快照。只有确实没有存档时才使用 `pack.initial`。

回归场景：保存了高难关卡第 50 回合，父地图或当前关卡首次请求失败；随后重试，仍恢复原回合和父地图入口。另测关卡 ID 被删除，确保迁移不会假装成正常继续游戏。

### 3. F003：把“队列处理完成”和“成功落盘”分开

保留 `games/dafeiyu/app/autosave.ts:16` 的合并策略，增加最新未持久化快照和失败状态。写入成功后只清理对应版本；失败时保留该版本，后续新快照可以替换它。`flush()` 失败应向调用者暴露，或返回明确结果，不能继续表示持久化完成。将游戏三个槽接入已有 `onStatus` 能力，参见 `app/bootstrap.ts:48` 的编辑器提示模式。

回归场景：写第 1 版失败，在无新编辑时恢复存储并显式重试，仍能保存第 1 版；若期间产生第 2 版，应最终保存第 2 版；持续配额不足时不得无限忙循环。

### 4. F004：消除重复解析分支，显式处理预算耗尽

最小复现是横向 11 格：第一格叠放 `BABA / ROCK`，其余格各叠放两份 `IS YOU AND PUSH AND STOP AND WIN AND FLOAT`。共 22 个文本单位，两个主语都应获得五条规则。实测正序只有 BABA 五条，逆序只有 ROCK 五条。

在 `games/dafeiyu/rules/syntax.ts:99` 建立词堆时按 `name + type` 合并等价词，保留来源 ID 用于文本高亮；解析层再按等价状态削减重复工作。不能仅扩大 `768`，也不能在超限时继续返回看似完整的规则列表。现有浅层叠词测试见 `games/test/dafeiyu.test.mjs:542`；新增上述完整语义及排列不变性测试。

### 5. F005：修复真正能观测当前渲染的验证信号

更新 `games/dafeiyu/verify-web-corpus.mjs:39` 的探针，使其识别当前场景 bundle 的执行，以及之后的队列提交。单独统计 bundle 编码阶段的 `draw()` 仍不够，因为缓存 bundle 不会每帧重新编码；单独统计任意队列提交也不足以证明棋盘已画出。

先用一个内置关卡检查打开、移动、撤销、重开和实际渲染，再运行官方全量扫描。在支持 WebGPU 的验证环境中接入这个小型冒烟任务；全量扫描可以单独运行。当前探针在 24 帧内观测到 24 次 bundle 执行、0 次直接场景 draw，随后 `first-dive` 被误判超时，详见 `artifacts/dafeiyu/debt-browser-probe.json`。

## 快速收益清单

- [x] **F001**：移除任意读取异常时自动清槽的策略，并让调用方能区分不可用与空槽。
- [x] **F005**：更新 bundle 渲染探针，恢复单关冒烟和全量浏览器验证能力。
- [x] **F007**：失败后释放音频加载 job，允许后续操作有限重试。

## 看起来有问题，但目前合理

- **`bootstrap.ts` 超过千行。** 它确实集中编排状态，但本次问题的直接原因是失败处理和提交时机。按行数拆文件不会解决 F002/F003。先修提交边界；只有出现实际复用需求再提取恢复协调器。见 `games/dafeiyu/app/bootstrap.ts:191`、`:856`。
- **没有把所有精灵全局按图集排序。** `rendering/scene-batches.ts:56`、`:80` 按图集上传后按原始连续区间重放，保证透明、叠放元素的顺序，直接全局排序会改变画面。
- **运行时仍有标签图集缓存。** `rendering/scene.ts:448` 已在 8 页或 16 MiB 处整理，`:771` 有资源销毁；没有证据支持“无限 GPU 缓存泄漏”的结论。
- **规则上下文存在阶段快照。** `rules/game.ts:100` 用于保持阶段内条件一致，不能为了减少扫描而随意改成实时共享可变上下文。
- **撤销历史保留单位顺序。** `rules/history.ts:20` 保存变化单位，结构变化时才保存顺序；`rules/game.ts:506` 将过去历史限制为 256，已有成本控制。
- **解压实现有边界。** `levels/baba-format.ts:87` 已在流式解压时检查输出限额。F006 是有效对象总量及运行预算问题，不能描述为无界解压。
- **音频声道和转场资源有释放。** `audio/LagoonAudio.ts:38` 限制声音数量，`:173` 同声道替换，`:190` 注销及销毁；`rendering/portal.ts:134` 处理恢复、释放与待完成转场，无证据表明重复操作会无限累积这些资源。

## 九个维度的覆盖结论

| 维度 | 本次结论 |
|---|---|
| 架构退化 | F002 的恢复提交边界需要收紧；未仅按文件长度提出拆分。 |
| 一致性 | F003：编辑器已有保存错误提示，游戏三个存档槽未接入，见 `app/bootstrap.ts:45`、`:48`。 |
| 类型与契约 | F004 的部分规则结果、F006 的导入预算是已确认的契约缺口；未把类型断言本身当作问题。 |
| 测试 | F001–F004 的异常/复杂状态缺少相应回归；F005 的浏览器探针已失效。已有成功路径测试通过。 |
| 依赖与配置 | 未确认重大问题；漏洞扫描被网络权限阻断，不能据此判断没有 CVE。未安装额外依赖分析工具。 |
| 性能与资源 | F006；已有合批、缓存、增量撤销应保留，进一步热路径优化需浏览器实测。 |
| 错误与可观察性 | F001–F003、F007 均有明确异常恢复缺口。 |
| 安全卫生 | 本次范围未确认重大问题。F006 按容量与响应性问题记录；本次不是完整安全审计。 |
| 文档漂移 | README 声称逐关脚本检查 WebGPU 绘制，但当前脚本实际超时，见 `games/dafeiyu/README.md:73` 与 F005。 |

## 检查、测量和限制

- 已读取范围内 README、清单、适用 `AGENTS.md`，检查最近 200 条提交及六个月变更统计，并比较代码量前 20 与变更频次前 20。近期范围内仅 4 次提交，不能把这个短历史当成长期热点统计。主要交集为 `app/bootstrap.ts`、`rendering/scene.ts` 及浏览器验证脚本；文件大小本身未记为缺陷。
- `npm run typecheck`、`npm test`、`GAME_FILTER=dafeiyu npm run build` 均通过，但这三项命中 Nx 缓存，不能表述为全部重新执行。日志在 `artifacts/dafeiyu/debt-typecheck.log`、`debt-test.log`、`debt-build.log`。
- 另行实际执行 `node --experimental-test-coverage --test games/test/dafeiyu.test.mjs`：**23/23 通过**。`node --test games/test/single-slot-save.test.mjs`：**6/6 通过**。现有成功测试没有排除上述故障注入结果。
- 覆盖率仅针对该测试导入的模块：`rules/game.ts` 行 88.85%、分支 74.62%；`syntax.ts` 行 98.83%、分支 86.99%；`app/autosave.ts` 行 98.08%，但失败处理尚未有效覆盖。`bootstrap`、场景、GUI、音频未计入这次单元测试覆盖率，不能将合计值视为整个游戏覆盖率。详见 `artifacts/dafeiyu/debt-coverage.log`。
- 本地 ESLint 检查游戏 35 个文件：0 error、0 warning。日志在 `artifacts/dafeiyu/debt-eslint.json`。
- `npm audit --json` 无法连接 registry（`EACCES`）；未得出依赖漏洞结论。`knip`、`madge`、`depcheck` 未安装，未自动下载。详见 `artifacts/dafeiyu/debt-npm-audit.json`。
- 主代理已独立运行逻辑故障探针，记录规则顺序差异、写入失败后未重试、读取错误进入删除，以及小文件展开。探针及结果见 `artifacts/dafeiyu/debt-logic-probe.mjs`、`debt-logic-probe.json`。F001 的删除实测使用注入的 MemorySaveBackend，证明错误分类和删除决策，不代表已破坏用户实际存档。
- F002 以实际 `openStart` 方法的隔离执行确认回退，后续覆盖由 `show()` → `save()` 调用链确认；没有在用户真实存档上制造丢失。
- F007 使用实际音频源码的隔离网络/mixer 故障注入，首次 HTTP 503 后恢复网络，多次解锁及后台恢复仍只请求各一次；没有把它表述为已完成真实设备音频故障测试。
- 真实 Chromium/WebGPU 探针确认 F005：24 次 bundle 执行、0 次直接场景 draw，首关渲染检测超时。**本次未完成 596 关的浏览器逐关扫描或全部解法回放。**
- 对本地 596 个官方关卡初始单位，额外比较正序与逆序规则标签，未出现差异。F004 来自构造的合法叠词状态，不能外推为这 596 个初始棋盘已发生错误。
- 性能样本为本机 Node v24.19.0 单次执行，不是浏览器帧率或 p95：无规则密集棋盘 1,024 / 4,096 / 16,384 / 65,536 单位的等待回合分别约 **10 / 21 / 52 / 188 ms**。未运行 210 万单位极端输入；无需使环境失去响应即可确认预算缺口。
- 审计探针和日志位于忽略的 `artifacts/`，只用于复核证据，不属于正式产品测试的新增实现。

## 留给维护者的设计问题

这些问题不阻塞以上修复，也不作为已确认缺陷：

1. 社区关卡需要支持的最大单位数、解析复杂度和目标设备响应时间是多少？如果不能限制规模，F006 的 worker 化才有明确验收标准。
2. 损坏、旧版本存档的策略是保留备份、可导出恢复，还是明确允许删除？F001 不应靠所有异常共用一个清理策略决定。
3. 本地导入包是否需要正式存档？当前 `app/bootstrap.ts:204`–`:205` 明确排除未登记包；这是现有行为，未当作当前存档丢失问题。
4. 哪个有 WebGPU 能力的环境适合运行小型浏览器门禁？当前部署工作流只执行常规检查和构建，见 `.github/workflows/deploy-pages.yml:46`。
