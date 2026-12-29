# 平台接入与排查

先用安装版 SDK 的 `PlatformDefinition` 或 `PlatformExtension` 检查声明，配置和方法写在同一个模块中。例如在入口写 `playback: { resolve }`，构建后检查清单中的 `capabilities.playback` 是否包含 `"resolve"`。拆分文件时可标注 `PlatformPlayback`、`PlatformLyrics` 等模块类型

## 平台归属

- 一份插件可注册多个平台，同一 ID 在本包中只出现一次。声明已存在的主平台 ID 会触发接管。只补充已有平台的能力时使用 `target`，保留歌曲的 `source` 和 `id`
- `PlatformContext` 提供主平台的设置、会话、独立网页和进度通道。平台选项在声明中给出默认值，用 `context.settings.get` 读取
- `ExtensionContext` 提供目标 `platformId` 和插件通用服务。扩展只能读取自己的插件设置，用 `context.getSetting`。目标平台停用或未安装时扩展不可用
- 多平台包按请求传递上下文，不能把当前账号或信号写进模块级变量。切换单个平台只会取消它的请求，不一定触发整包 `deactivate`

## 从用户操作追到处理器

- **搜索和播放**　`search.tracks` 返回的 `Track.source` 使用平台 ID，保留可供后续取址的稳定曲目 ID，时长用毫秒。过滤无效行后，`nextOffset` 按服务端实际消费的条数推进。`playback.resolve` 的 `refreshAt` 须为 Unix 毫秒时间戳（不要填剩余秒数）；试听片段标记 `isTrial: true`。带 `ownerId` 的私有曲目仅允许所属账号请求 `purpose: "play"`
- **歌单、歌词与评论**　`resource.playlist` 需通过 `context.emit` 分批推送 `meta`、`ids` 和 `tracks`（120 秒超时）。`lyrics.get` 与 `lyrics.formats` 一起声明；匹配其他来源时增加 `lyrics.search`，将候选的 `extra.id` 传给 `lyrics.get`。`comments.list` 配套声明 `comments.sorts`（仅 `recommended`、`hot`、`new`，第一项为默认值），翻页保留游标。`link.parse` 配套声明 `link.hosts` 或 `link.protocols`
- **登录与续期**　在 `auth` 中声明账号信息并实现 `auth.status`。通过 `context.session.credentials` 读取凭据；`auth.login` / `auth.web` / `auth.qrCommit` 成功时调用 `session.replace(credentials, "login")`，`auth.refresh` 续期成功调用 `session.replace(next)` 时**省略第二个参数**。短暂网络错误返回 `false` 保留会话，确认失效才传 `({}, "expired")`
- **曲库、云盘与发现**　`library.collections` 与 `library.playlists` / `library.albums` **互斥**，不能同时声明；`library.subscribeArtist` 与 `library.followArtist` 互斥；`library.like` 依赖 `library.likes`；`library.likedTracks` 用 `context.emit` 分批推送。`cloud.list` 自行决定每页条数，曲目需标 `cloud: true`（`nextOffset` 按原始条数递增），`cloud.upload` 用 `context.emit` 推送上传进度（30 分钟超时）。`discover.*` 卡片需配套对应 `resource.*`；电台模式在 `recommend.radioModes` 中声明

## 能力没有出现时

1. 对照 `dist/manifest.json` 的 `platforms` 与入口导出，按模块核对方法列表和配置
2. 在插件管理中确认目标平台已启用，检查是否有其他插件接管同一平台，以及需要的播放器权限是否开启
3. 导入本次生成的安装包。用同一个资源 ID 重试，分别检查原始响应、映射结果和播放器收到的数据

[在线音源](https://splayer-next.imsyy.top/plugins/platform) · [扩展平台能力](https://splayer-next.imsyy.top/plugins/extension) · [音频、歌词与评论](https://splayer-next.imsyy.top/plugins/media) · [账号](https://splayer-next.imsyy.top/plugins/account)
