# 平台接入与排查

先用安装版 SDK 的 `PlatformDefinition` 或 `PlatformExtension` 检查声明，用 `PlatformActions` 核对处理器入参和结果。构建工具从 `handlers` 推导能力，只有实际实现的方法才放进对象

## 平台归属

- 一份插件可注册多个平台，同一 ID 在本包中只出现一次。声明已存在的主平台 ID 会触发接管。只补充已有平台的能力时使用 `target`，保留歌曲的 `source` 和 `id`
- `PlatformContext` 提供主平台的设置、会话、独立网页和进度通道。平台选项在声明中给出默认值，用 `context.settings.get` 读取
- `ExtensionContext` 提供目标 `platformId` 和插件通用服务。扩展只能读取自己的插件设置，用 `context.getSetting`。目标平台停用或未安装时扩展不可用
- 多平台包按请求传递上下文，不能把当前账号或信号写进模块级变量。切换单个平台只会取消它的请求，不一定触发整包 `deactivate`

## 从用户操作追到处理器

- **搜索和播放**　`search.tracks` 返回的 `Track.source` 使用平台 ID，保留可供后续取址的稳定曲目 ID。时长用毫秒。过滤无效行后，`nextOffset` 按服务端实际消费的条数推进。验证第二页及空结果，再用结果中的同一首歌调用 `playback.resolve`
- **歌词匹配**　`lyrics.get` 与 `lyricFormats` 一起声明。匹配本地或其他平台的歌曲时，在同一实现内增加 `lyrics.search`，把候选的 `extra.id` 和附加标识传到取词请求。区分无匹配、无歌词和请求失败
- **评论与链接**　`comments.list` 配套声明 `commentSorts`。分页保留服务端游标，楼中楼使用目标评论的标识。`link.parse` 配套声明 `hosts` 或 `protocols`，粘贴链接即可触发解析，预览阶段不执行播放或跳转
- **登录和个人资源**　在 `auth` 中声明账号信息并实现 `auth.status`。使用 `context.session.credentials` 读取本次会话，变更时通过 `session.replace` 提交完整凭据。短暂网络错误保留会话，明确失效才清除。私有曲目保留 `ownerId`，凭据不进入曲目、普通存储或日志

## 能力没有出现时

1. 对照 `dist/manifest.json` 的 `platforms` 与入口导出，确认被打包的是目标平台、能力名和配套声明
2. 在插件详情检查当前平台由哪个插件提供、扩展目标是否启用、需要的宿主权限是否被关闭
3. 重新加载开发目录或导入本次生成的安装包。用同一个资源 ID 重试，分别检查原始响应、映射结果和播放器收到的数据

[在线音源](https://splayer-next.imsyy.top/plugins/platform) · [扩展平台能力](https://splayer-next.imsyy.top/plugins/extension) · [音频、歌词与评论](https://splayer-next.imsyy.top/plugins/media) · [账号](https://splayer-next.imsyy.top/plugins/account)
