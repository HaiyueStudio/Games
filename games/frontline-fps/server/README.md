# Frontline FPS 联机服务器

技术栈为 **Node.js 24 + TypeScript + ws**。使用原生 HTTP 提供健康检查、房间列表和静态游戏资源，WebSocket 承载对战协议。服务器单独打包规则与导航代码，运行时仅依赖 `ws`，不需要浏览器、WebGPU、模型渲染或数据库。

选择这套技术是为了直接复用本游戏的确定性规则、地图碰撞和 Haiyue NavMesh。浏览器与服务器使用同一个移动函数，便于预测后按服务器结果校正；房间、连接与部署保持独立，可以迁移到普通 Linux 主机。`ws` 的服务端 API 见[官方文档](https://github.com/websockets/ws/blob/master/doc/ws.md)。

## 本地运行

在 Games 仓库根目录：

```powershell
npm ci
npm run build:target -- game:frontline-fps
npm run server:package
npm run server:start
```

打开 `http://localhost:8787/`，会进入联机模式。连接成功后点击“继续对战”。打开第二个浏览器，使用相同房间码即可对战。也可在原游戏菜单点击“多人联机”，填写 `ws://localhost:8787/ws`、房间码和昵称。

快速加入指定房间：

```text
http://localhost:8787/games/frontline-fps/index.html?online=1&room=FRIENDS&name=ALICE&map=ice-arena
```

若前端在其他地址，额外指定 URL 编码后的 `server=ws://localhost:8787/ws`。HTTPS 页面须使用 `wss://` 地址。房间不存在时由第一名玩家创建，地图采用创建者的选择；后续加入者使用房间已有地图。

## 服务端行为

- 每房间 10 个席位，团队模式自动平衡双方真人数量，虫潮模式全员合作；空余席位由 AI 填充。
- 以固定 **60Hz** 执行规则，按 **20Hz** 广播紧凑 JSON 状态。命中、伤害、血量、弹药、手雷、重生和胜负全部由服务器计算。
- 输入绑定当前 WebSocket 的席位，客户端不能上传位置、血量、比分或指定其他角色。序列号去重、移动量限幅；每模拟步合并待处理输入，采用最新的连续控制状态并保留开火、投雷等动作，每名角色仍只执行一次移动，避免短暂积压导致错误断开或旧动作延迟执行。
- 客户端预测自身移动，收到确认序号后重放尚未确认的输入；其他角色插值显示。当前没有命中回溯或延迟补偿。
- 房间只有一名连接玩家时，失焦或暂停会冻结整场模拟，包括机器人、投掷物、重生和比赛计时。有多名连接玩家时只停止暂停者自己的输入和 AI 决策，其他角色继续；人数变化时自动重新计算暂停范围。恢复时保留原有 AI 控制模式，并清空旧输入。P 可以将自己的角色交给服务器 AI，随后接回。
- 非主动断线会由 AI 接管，保留 **30 秒**重连资格。重连令牌只保存在客户端内存中，恢复同一席位和角色状态；主动退出立即释放席位。
- 没有真人连接时停止房间模拟，空房 **60 秒**后回收；有真人的对局结束 **10 秒**后自动开始下一局。
- 超长消息、异常输入、发送速率、积压输入和慢连接均有上限；每条入站消息最大 4KB。心跳用于回收失联连接。
- SIGTERM / SIGINT 会关闭房间、WebSocket、计时器与 HTTP 服务。

这是单进程、小规模公开内测服务器。房间和战绩位于内存中，进程重启后清空；重连令牌也随之失效，客户端会尝试重新加入。当前没有账号系统、私密房间密码、跨进程房间协调或完整竞技反作弊。客户端会收到所有角色的公开对战状态，尚未实现按可见区域裁剪的网络状态。

## 配置

| 环境变量 | 默认值 | 用途 |
| --- | --- | --- |
| `PORT` | `8787` | HTTP 与 WebSocket 共用端口；支持 Render 注入 |
| `HOST` | `0.0.0.0` | 监听地址 |
| `MAX_ROOMS` | `4` | 最大房间数；Render 免费配置设为 1 |
| `MAX_CONNECTIONS` | `50` | 最大并发 WebSocket 连接 |
| `ALLOWED_ORIGINS` | 空 | 逗号分隔的浏览器 Origin 白名单；空时允许任意 Origin |
| `PUBLIC_ROOT` | 编译产物旁的 `public/` | 静态客户端资源目录 |

Origin 白名单属于浏览器来源检查，不是账号鉴权；无 Origin 的 Node AI 客户端可以连接。生产静态目录由打包脚本从游戏清单逐项复制，不应把 `PUBLIC_ROOT` 指向整个源代码仓库。

HTTP 接口：

- `GET /healthz`：房间数、在线人数、调度步数、丢弃的追赶时间及同步频率。
- `GET /rooms`：可用房间、地图、人数、容量和对局阶段；不包含重连令牌。
- `GET /`：打开打包后的游戏。
- `WS /ws`：游戏协议。

## Render 部署

根目录的 `render.yaml` 已定义免费 Web Service、新加坡区域、Node 版本、构建命令、启动命令和 `/healthz` 健康检查。推送到自己的 GitHub 仓库后，可在 Render 使用该 Blueprint 创建服务。本提交没有代为创建云服务。

构建先生成浏览器和服务器产物，再复制客户端需要的资源，最后安装服务器独立锁文件中的生产依赖。连接地址为 `wss://你的服务.onrender.com/ws`；直接打开该服务的 HTTPS 首页也可以加入房间。Render 对端口和健康检查的要求见[Web Services](https://render.com/docs/web-services)与[Health Checks](https://render.com/docs/health-checks)。

免费额度是否够用取决于同时在线人数、实际出站流量和 AI 模拟开销。当前配置只允许一个房间，没有进行生产容量承诺。`/healthz` 中 `droppedMs` 持续增长表示实例无法按时追赶模拟，需要降低房间负载或增加计算资源。服务器重启或休眠后不会恢复原有房间。

按 Render 的[免费实例说明](https://render.com/docs/free)，连续 15 分钟没有入站 HTTP 请求或 WebSocket 消息会休眠，唤醒通常需要约一分钟。客户端初次连接会等待并重试最多 90 秒，适合小规模测试；正式对战宜使用常驻实例。

## 外部 AI 协议

协议版本 3，文本 JSON。每个 WebSocket 只能控制自己的一个席位。通过创建多个连接，可以让外部智能体与真人、内置 AI 同场对战。

```js
// Node 客户端：import WebSocket from 'ws';
const socket = new WebSocket('ws://localhost:8787/ws');
socket.onopen = () => socket.send(JSON.stringify({
  type: 'join', version: 3, room: 'AGENTS', name: 'BOT-1', map: 'ice-arena',
}));
let sequence = 0;
// 收到 welcome 得到 playerId 和 token；收到 state 读取观测。
// 最多以 60Hz 刷新控制；一次性动作放在单条输入中。
function input(command) {
  socket.send(JSON.stringify({ type: 'input', seq: ++sequence, command }));
}
input({ forward: 1, yaw: 0, pitch: 0, fire: false });
// 释放按住的操作：{type:'release'}
// 暂停/恢复：{type:'pause',paused:true} / {type:'pause',paused:false}
// AI 接管 / 恢复外部控制：{type:'control',ai:true/false}
// 主动退出：{type:'leave'}
```

实际调用 `input()` 应在收到 `welcome` 后开始；恢复连接时，序列号从 `state.ack + 1` 继续。重连发送相同 join 数据并附加 welcome 中的 `token`。普通输入约 250ms 不刷新便不再持续；控制范围、快照字段和压缩数组定义见 [`network/protocol.ts`](../network/protocol.ts)。

浏览器接口也支持 `frontline.connect({url,room,name,map})`、`frontline.disconnect()` 和 `frontline.network()`；`snapshot().localPlayerId` 是当前真人席位，可能不是 0。联机时 `frontline.control(id, ...)` 和 `frontline.command(id, ...)` 只允许操作自己的席位。

## 验证

```powershell
npm run server:test
npm run server:verify
```

单元与真实 WebSocket 测试检查协议、输入权限、重连、AI 补位、空房回收、席位平衡和服务容量。浏览器验证启动两个独立 Chrome 实例，检查同房移动、换枪、射击、装弹、手雷、单人暂停、AI 接管和重连，输出 `artifacts/frontline-network/`。同步测试会暂时保护测试真人，避免 AI 击杀干扰按键和协议断言；它不是性能基准。

输入可设置 `grenadeKind: "he" | "flash" | "smoke"`，`grenade: true` 投掷。快照包含持续烟雾 `smokes` 及每个角色的道具库存、当前种类与致盲状态；这些状态由服务器计算，客户端不能设置致盲时间、伤害或库存。v1/v2 客户端会收到版本不一致错误。

`map: "swarm-outpost"` 创建合作坚守房间。所有席位属于守军阵营，空位仍由 AI 补齐。v3 状态的 `swarm` 字段包含反应堆耐久、波次、累计击杀及紧凑敌人数组；不发送导航路径、控制器寻路状态等服务端细节。虫潮生成、精英弱点/装甲伤害、补给与胜负均由服务器判定，中途加入和重连恢复当前防守进度。
