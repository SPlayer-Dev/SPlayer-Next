---
pageClass: plugin-api
---

# 插件 API

在插件入口声明平台、菜单、设置和权限，处理插件初始化、停用和歌曲菜单点击

- [宿主服务](/plugins/host)　网络、曲库搜索、设置、存储、通知、日志、平台会话和网页任务
- [播放控制与事件](/plugins/player)　当前歌曲、播放队列、音量、模式和歌词事件
- [搜索、资源与链接](/plugins/catalog)　单曲、专辑、歌手、歌单、分享链接和听歌识曲
- [音频、歌词与评论](/plugins/media)　播放、下载、听歌记录、封面、歌词匹配和楼中楼
- [登录与签到](/plugins/account)　手动登录、网页登录、扫码登录、续期和签到
- [个人曲库](/plugins/library)　喜欢、收藏、歌手关注和歌单编辑
- [云盘与上传](/plugins/cloud)　文件列表、匹配、删除和上传进度
- [发现与推荐](/plugins/discovery)　推荐卡片、每日推荐、私人电台和智能推荐

## 声明插件 {#define-plugin}

`definePlugin(definition)`

从 `@splayer/sdk` 导入。参数和返回值都是 `PluginDefinition`。在 `src/index.ts` 默认导出返回值，构建工具从中提取清单

| 参数          | 类型                                          | 必填 | 说明                                                                |
| ------------- | --------------------------------------------- | :--: | ------------------------------------------------------------------- |
| `id`          | `string`                                      |  是  | 安装、升级和存储共用的稳定标识，如 `org.example.music`              |
| `name`        | `string`                                      |  是  | 插件管理页显示的名称，1 至 160 个字符                               |
| `description` | `string`                                      |  否  | 插件功能说明，最多 8192 个字符                                      |
| `author`      | `string`                                      |  否  | 公开的作者名，最多 160 个字符。更换作者会触发安装确认               |
| `homepage`    | `string`                                      |  否  | HTTP 或 HTTPS 项目主页                                              |
| `updateUrl`   | `string`                                      |  否  | 在线检查更新使用的 `.spkg` 直链，发行版使用 HTTPS                   |
| `changelog`   | `string`                                      |  否  | 当前版本的更新说明，最多 8192 个字符                                |
| `grant`       | `PluginGrant[]`                               |  否  | 要申请的 [宿主权限](/plugins/host#grants)，默认空数组               |
| `events`      | `PlaybackEventKind[]`                         |  否  | 要订阅的 [播放事件](/plugins/player#events)，启用后会提前加载此插件 |
| `settings`    | `PluginSettingItem[]`                         |  否  | 插件自身的 [设置项](#settings)，最多 128 项                         |
| `menus`       | `PluginMenuItem[]`                            |  否  | 最多 64 个 [歌曲菜单](#menus)，需同时实现 `menuClick`               |
| `platforms`   | `(PlatformDefinition \| PlatformExtension)[]` |  否  | 最多 32 个 [平台声明](#platforms)，工具插件可省略                   |

::: details 标识、键名和重复项
插件和平台 ID 最多 100 个字符，以小写字母开头，后续可以使用小写字母、数字、`_` 和 `-`，分段用 `.`，不能有空段。用 `isPluginId(value)`、`isPlatformId(value)` 检查系统保留名。平台还保留了 `local`、`streaming`、`plugin`、`auto`、`self`、`ttml`、`am`、`external` 和 `embedded`

设置键、菜单 ID 和选项值为 1 至 100 个字符，可用大小写字母、数字、`_`、`-`、`.`，首字符不能是 `.`。避免使用对象原型上的属性名。权限、事件、菜单 ID、同一作用域的设置键和同一控件的选项值不能重复
:::

### 构建清单 {#manifest}

SDK 将插件声明写入 `dist/manifest.json`（`PackageManifest`），构建时生成以下字段

- `formatVersion`　插件包格式版本，当前为 `2`
- `version`　`package.json` 的 `version`，使用语义化版本号
- `sdk`　兼容的插件接口版本范围，取自 `package.json` 的 `splayer.sdk`，默认是 `^` 加 `PLUGIN_API_VERSION`。仅更新脚手架或 Skill 时，接口版本保持不变
- `entry`　包根目录下的 ESM 入口，默认 `index.mjs`
- `platforms[].capabilities`　从各平台的 `handlers` 提取的方法名，按名称排序

## 生命周期与菜单 {#lifecycle}

### 初始化插件 {#activate}

`activate(context)`

每个插件实例只调用一次，用于订阅播放事件和监听设置变化

| 参数      | 类型            | 必填 | 说明                                                              |
| --------- | --------------- | :--: | ----------------------------------------------------------------- |
| `context` | `PluginContext` |  是  | [宿主服务](/plugins/host#context) 和随插件实例一起失效的 `signal` |

**返回**　`void | Promise<void>` 异步初始化完成前，播放器会等待。插件加载超时为 10 秒

### 释放资源 {#deactivate}

`deactivate()`

停用时，播放器先触发 `signal` 并移除订阅。插件负责关闭自己创建的连接、计时器和文件监听

**参数**　无

**返回**　`void | Promise<void>` 异步清理完成后结束

### 处理歌曲菜单点击 {#menus}

`menuClick(request, context)`

在 `menus` 声明 `{ id, label, sources? }` 并申请 `ui`。`sources` 是可见来源 ID 数组，省略时不限来源。私有歌曲不显示插件菜单，调用超时为 15 秒

| 参数             | 类型            | 必填 | 说明                                |
| ---------------- | --------------- | :--: | ----------------------------------- |
| `request.menuId` | `string`        |  是  | 用户点击的菜单 ID                   |
| `request.track`  | `Track`         |  是  | 用户右键选中的 [曲目](/types#track) |
| `context`        | `PluginContext` |  是  | 当前菜单请求的上下文                |

**返回**　`Promise<MenuClickRes> | MenuClickRes` 无需界面操作时返回 `{}`。见 [复制歌曲信息](/plugins/tools#copy)

| 字段        | 类型     | 说明                                |
| ----------- | -------- | ----------------------------------- |
| `toast?`    | `string` | 提示文字，最多 4096 个字符          |
| `copyText?` | `string` | 写入剪贴板的文本，最多 65536 个字符 |
| `openUrl?`  | `string` | 要打开的 HTTP 或 HTTPS 链接         |

## 设置项 {#settings}

顶层 `settings` 通过 [`context.getSetting`](/plugins/host#get-setting) 读取。平台内的 `settings` 通过 [`context.settings.get`](/plugins/host#platform-settings) 读取。两者都需要 `key`、`label`、`type` 和 `default`，可用 `description?: string` 添加说明

- `switch`　默认值为 `boolean`
- `select`　`options` 为 1 至 128 个 `{ label, value }`，默认值为其中一个 `value` 字符串
- `number`　仅插件设置。默认值为有限数字，可用 `min`、`max` 限定范围，包含边界
- `text`　仅插件设置。默认值为字符串，最多 8192 个字符，可设置 `placeholder`

平台设置仅支持开关和单选。`parent` 引用前面声明的顶层开关，`beta` 显示测试标记，`confirm: { title, content }` 在开启开关或切换选项前要求确认。改变登录环境的选项可标记 `sessionScoped: true`，修改后需要重新校验会话

## 平台注册 {#platforms}

主平台使用 `{ id, name, handlers }`，每个平台至少实现一个方法。`id` 是写入歌曲、歌单和播放历史的 `source`。同一平台只能有一个主提供方，切换只影响冲突的 ID

- `auth?, settings?, checkIn?`　[账号设置与签到](/plugins/account)。登录、签到、个人曲库和云盘都需要 `auth` 和 [`auth.status`](/plugins/account#auth-status)
- `qualities?, recordSetting?`　[音质和听歌记录](/plugins/media#playback) 的可选档位与开关键
- `lyricFormats?, ttml?`　[返回的歌词格式与索引前缀](/plugins/media#lyrics)
- `commentSorts?, commentLabels?`　[评论排序和自定义标签](/plugins/media#comments)
- `hosts?, protocols?`　[链接解析范围](/plugins/catalog#link-parse)
- `cloudPageSize?`　[云盘分页大小](/plugins/cloud#cloud-list)。设置分页大小或提供上传、匹配、删除功能时需实现 `cloud.list`
- `radioModes?, utcOffset?, dailyHour?`　[电台模式和每日刷新时间](/plugins/discovery#recommendations)

[平台扩展](/plugins/extension) 使用 `{ target, handlers, qualities?, lyricFormats? }`，支持 [六项媒体能力](/plugins/extension#extensions)。同一个包内的 `id` 和 `target` 不能重复

## 实现处理器 {#handlers}

平台方法签名为 `(query, context) => result`，可以同步返回，也可以返回 `Promise`。各方法的「参数」列出 `query` 的字段，`?` 表示可选。没有业务参数时，第一个参数为 `undefined`，例如 `"auth.status"(_, context)`

在 `handlers` 中直接实现时，`definePlugin` 会推断类型。将方法写到独立文件时，可以用 `PlatformActions` 指定函数类型

```ts
import type { PlatformActions } from "@splayer/sdk";

/** 根据歌曲 ID 返回完整音频地址 */
export const resolveAudio: PlatformActions["playback.resolve"] = ({ track }) => ({
  url: `https://music.example.org/audio/${encodeURIComponent(track.id)}.mp3`,
  isTrial: false,
});
```

在平台入口导入该函数并注册 `handlers: { "playback.resolve": resolveAudio }`。仅需要入参或结果类型时，使用 `PlatformInput<"playback.resolve">` 和 `PlatformResult<"playback.resolve">`。主平台与补充平台的 [上下文](/plugins/host#context) 不同
