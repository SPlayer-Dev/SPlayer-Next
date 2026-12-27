# 在线平台

平台把服务端协议转换成播放器能理解的数据。每个平台用稳定的 `id` 标识来源，通过 `name` 提供显示名称。`handlers` 里的方法决定哪些功能可以调用，构建工具会据此生成 `capabilities`

只提供搜索的曲库、只做歌词匹配的服务也可以注册自己的平台。为已有平台补充媒体能力时使用 [`target`](/plugins/extension)，保留原有资源标识

## 从搜索增加设置和评论

把[模板](/plugins/development)的 `src/index.ts` 替换为以下代码，重建并安装。搜索一个关键词，切换“显示示例作者”后换词再搜，观察署名变化。也可以在曲目评论中切换热门和最新

```ts
import { definePlugin } from "@splayer/sdk";

export default definePlugin({
  id: "org.example.music",
  name: "Example Music",
  platforms: [
    {
      id: "org.example.music.demo",
      name: "Demo",
      settings: [{ key: "includeAuthor", type: "switch", label: "显示示例作者", default: true }],
      commentSorts: ["hot", "new"],
      handlers: {
        /** 返回一页示例曲目 */
        "search.tracks"({ keyword, offset }, context) {
          context.signal.throwIfAborted();
          const artists = context.settings.get("includeAuthor") ? [{ name: "Demo" }] : [];
          const items = offset
            ? []
            : [{ id: "demo", source: context.platformId, title: keyword, artists, duration: 0 }];
          return { items, total: 1, nextOffset: 1, hasMore: false };
        },
        /** 仅为本平台的示例曲目提供评论 */
        "comments.list"({ track, sort, page }, { platformId }) {
          const matched = track.source === platformId && track.id === "demo";
          const list =
            matched && page === 1
              ? [{ id: "hello", userName: "Demo", text: "Demo · " + sort }]
              : [];
          return { list, total: matched ? 1 : 0, hasMore: false };
        },
      },
    },
  ],
});
```

`settings` 声明平台专有的开关或选择器，`default` 必填。`parent` 需要指向前面声明的顶层开关。处理器读取 `context.settings.get(key)` 就能获得当前生效的值，用户没有覆盖时使用声明默认值

## 功能分工

| 业务       | 插件实现                                                                                                | 播放器负责                                     |
| ---------- | ------------------------------------------------------------------------------------------------------- | ---------------------------------------------- |
| 搜索与详情 | `search.*` 和 `resource.*` 转换 ID、分页位置与资源模型                                                  | 分类、导航、列表和加载状态                     |
| 评论       | `comments.list`、可选的 `comments.replies`，按实际结果返回 `hasMore` 和游标                             | 排序、分页交互、文字、图片和语音展示           |
| 账号与曲库 | `auth.*`、`account.*`、`library.*`、`cloud.*` 处理远程数据                                              | 登录界面、会话保存、文件选择和状态刷新         |
| 播放与下载 | `playback.resolve` 说明可播放地址、音质和试听状态，`playback.download` 提供文件信息                     | 排队、预载、解码、输出、下载任务和已下载文件   |
| 歌词与封面 | `lyrics.get` 配合 `lyricFormats`，可用 `lyrics.search` 搜索候选，`cover.get` 和 `cover.motion` 提供封面 | 候选评分、格式解析、同步、展示及 AM 等来源策略 |
| 发现与推荐 | `discover.*`、`recommend.*` 提供列表和可选模式                                                          | 页面布局、切换和播放队列                       |
| 链接与识曲 | `link.parse` 声明精确的 `hosts` 或 `protocols`，`recognition.match` 匹配指纹                            | 分发、跳转和本地指纹提取                       |

通用文案由播放器翻译。例如提供 `library.artists` 后，实现 `library.followArtist` 表示关注，`library.subscribeArtist` 表示收藏，同一平台只选一种。插件无需返回按钮文案

`commentSorts` 按顺序列出可用排序，第一项是默认值。`recommended`、`hot` 和 `new` 使用播放器翻译。平台独有的排序可以通过 `commentLabels` 提供名称。详见[评论数据结构](/types#platform-comments)

## 账号与隐私

声明 `auth.userIdLabel` 与 `auth.status` 后，按需实现手动登录 `auth.login`、网页授权 `auth.web` 或扫码登录。扫码需要配套的 `auth.qrCreate`、`auth.qrCheck`、`auth.qrCommit`，只有当前二维码完成确认时才能提交登录。使用独立网页服务还需要声明 `web` 权限

所有平台的 `auth.qrCreate` 都返回本次扫码的 `key` 和非空 `content`。播放器可将文本编码成二维码，也可以直接显示插件返回的图片地址。切换提供方后，旧的扫码标识失效

播放器不会给 `auth.*` 额外设置超时。插件按平台规则处理网络超时，并响应 `context.signal` 的取消通知

调用 `context.web.login` 后，独立窗口会等待用户授权或关闭。页面就绪后，播放器每秒检查一次 `cookieUrl` 下的凭据，`required` 中的字段全部有值后关闭窗口并返回凭据。用户主动关窗时返回 `null`

播放器在上次查询结束后等待 1.5 秒再调用 `auth.qrCheck`，同一时刻只保留一次查询。插件判断二维码是否过期。返回 `expired` 后，播放器立即作废旧标识并重新取码。返回 `success` 后，保留候选凭据供 `auth.qrCommit` 提交。关闭弹窗或重新取码时，可通过 `auth.qrCancel` 清理对应标识的临时数据

读取 `context.session.credentials`，验证成功后调用 `context.session.replace(credentials, "login")` 提交完整会话。宿主检查请求和会话是否仍有效。普通续期提交完整新值，省略第二个参数。退出时宿主先清除本地会话，再调用可选的 `auth.logout`

云盘私有曲目要携带 `ownerId`。这类曲目只允许所属账号在原平台主动播放，不参与公共匹配、跨源、预载或下载。不要在返回值、日志、普通插件存储或错误信息里附带凭据

## 分批返回

`resource.playlist` 通过 `context.emit` 发送 `meta`、可选的 `ids` 和按原顺序排列的 `tracks` 批次。上传使用 `upload` 事件报告进度。切换来源或取消时检查 `context.signal`，停止后续请求与推送

完整方法签名见 [SDK](/plugins/sdk) 的 `PlatformActions`。未支持的能力直接省略
