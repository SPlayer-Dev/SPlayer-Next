# NCM 双人一起听协议逆向与模块说明

本目录实现 SPlayer-Next 的 **NCM 双人一起听（Listen Together）** 客户端逻辑。为便于代码审查与后续维护，本文档记录协议逆向来源、已知边界与模块划分。

## 逆向来源与验证方式

本功能的协议字段、实时推送通道与跨端恢复语义通过以下工作整理得到：

1. **官方桌面端静态资源逆向对照**：
   - macOS 官方客户端 `3.1.12 (build 3444)`（`resources.pack` 中 `webfiles/hybrid` 的一起听主包与房间/歌单/播放器子模块）
   - Windows x64 官方客户端 `3.1.46.205697`（`orpheus.ntpk` 中 `pub/hybrid` 的对应一起听模块；安装包 SHA-256 与 WinGet 官方清单一致，未运行安装程序）
   - 结合 CirrusMusic (MIT) 的 HTTP 轮询同步契约做交叉校验。
2. **协议端点与事件枚举**：
   - 共梳理出 16 个活跃的 `/api/listen/together/*` 业务端点，均经由主进程 Android EAPI 路径访问 `interface.music.163.com`（见 `electron/main/apis/netease/modules/listen_together.ts`）：
     - 房间与成员：`room/create`、`room/check`、`status/get`、`heartbeat`、`end/v2`、`end/check`
     - 邀请与通知：`play/invitation/accept`、`invite/message/send`、`sync/notice`
     - 播放与歌单同步：`play/command/report`、`sync/list/command/report`、`sync/playlist/get`
     - 共同可播权限：`privilege/get`
     - 断线重连：`restore/reconnect/info`、`device/reconnect/notice`
   - 实时消息通道通过 `/api/im/service/link/info` 获取临时 `wss://` 连接地址与保活间隔，在主进程订阅 `chatroom_msg_im_notice_new`（见 `electron/main/services/togetherPush.ts`），校验 `bizType === "listen_together"` 与 `chatRoomId`，处理房间事件 `20000`–`20013`（不含未定义的 `20007`）：
     - `20000` 播放指令、`20001` 队列变更、`20002` 成员加入、`20003` 房间结束
     - `20006` / `20011` / `20012` 会员或数字专辑权限变更
     - `20008` 服务端请求补报当前进度
   - 实房联调发现官方推送有时只在外层扩展字段携带 `userId` 而内层指令省略发送者；客户端因此对完整指令直接执行，并在疑似本机回声时回查快照，避免误判或回声循环。

## 实现范围与明确边界

- **仅支持双人一起听**：多人房与跟听链接（含 `isFLT=true`）在链接解析层显式拒绝。
- **不引入云信 SDK / 语音聊天 / 权益赠送**：实时推送只复用 NCM 自建 WebSocket 通道；未命中实时通道或断连时自动降级为 2 秒 HTTP 轮询与 20 秒房间心跳。
- **仅同步公开 NCM 曲库歌曲**：云盘曲目与非 NCM 音源在建房和切歌时自动过滤；受限试听仅走官方音源，不回退到缓存、下载或第三方插件。

## 模块划分

| 模块                                                            | 职责                                                                     |
| --------------------------------------------------------------- | ------------------------------------------------------------------------ |
| `electron/main/apis/netease/modules/listen_together.ts`         | 主进程 Android EAPI 端点封装（写入类接口禁用自动重试）                   |
| `electron/main/services/togetherPush.ts`                        | 主进程 WebSocket 长连接管理、域名校验、消息 ACK、去重与指数退避重连      |
| `electron/main/ipc/together.ts`                                 | 主窗口 IPC 订阅生命周期隔离与 `163cn.tv` 短链首跳解析（不携带凭据）      |
| `shared/types/together.ts` & `shared/utils/togetherProtocol.ts` | 跨进程共享类型、邀请文案/嵌套链接解析与播放指令校验                      |
| `src/apis/together/netease.ts`                                  | 渲染端严格响应解析（区分确认、明确拒绝、488 退房与未知状态）             |
| `src/services/together/types.ts`                                | 会话控制器对外接口、适配器契约与默认计时常量                             |
| `src/services/together/queueOrder.ts`                           | 有效曲序计算、随机/展示索引映射、1000 首同步窗口与有界曲目缓存           |
| `src/services/together/playCommand.ts`                          | 本地操作分类、远端收敛吸收、近期指令回显跟踪与跨曲快照判定               |
| `src/services/together/privileges.ts`                           | 双方共同可播范围查询、缓存过期与整曲/试听片段时间轴换算                  |
| `src/services/together/trialGuard.ts`                           | 受限曲目跳过、试听窗口校正与试听终点单次交接定时器                       |
| `src/services/together/session.ts`                              | 核心会话生命周期（建房、受邀加入、跨端恢复、仅断开本机、退出）与同步编排 |
| `src/stores/together.ts`                                        | Pinia 状态桥接、持久化恢复记录、队列过滤守卫与提示节流                   |
