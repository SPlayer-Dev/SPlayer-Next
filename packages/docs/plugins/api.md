---
pageClass: plugin-api
---

# 插件 API

插件的入口文件是 `src/index.ts`，只需默认导出 `definePlugin(...)` 的返回值即可。本页介绍插件的整体结构、入口字段与注册方式；具体的业务接口可按下方模块查阅：

| 接口                                 | 用途                                                       |
| ------------------------------------ | ---------------------------------------------------------- |
| [宿主服务](/plugins/host)            | 网络、曲库搜索、设置、存储、通知、日志、平台会话和网页任务 |
| [播放控制与事件](/plugins/player)    | 当前歌曲、播放队列、音量、模式和歌词事件                   |
| [搜索、资源与链接](/plugins/catalog) | 单曲、专辑、歌手、歌单、分享链接和听歌识曲                 |
| [音频、歌词与评论](/plugins/media)   | 播放、下载、听歌记录、封面、歌词匹配和楼中楼               |
| [登录与签到](/plugins/account)       | 手动登录、网页登录、扫码登录、续期和签到                   |
| [个人曲库](/plugins/library)         | 喜欢、收藏、歌手关注和歌单编辑                             |
| [云盘与上传](/plugins/cloud)         | 文件列表、匹配、删除和上传进度                             |
| [发现与推荐](/plugins/discovery)     | 推荐卡片、每日推荐、私人电台和智能推荐                     |

## 声明插件 {#define-plugin}

通过 `@splayer/sdk` 提供的 `definePlugin` 声明插件元数据、权限、菜单、设置和平台能力。下面是一个带歌曲右键菜单的最小工具插件示例：

```ts
import { definePlugin } from "@splayer/sdk";

export default definePlugin({
  id: "org.example.copy",
  name: "歌曲工具",
  grant: ["ui"],
  menus: [{ id: "copyTitle", label: "复制歌名", sources: ["local"] }],

  /** 将选中歌曲的标题交给播放器复制 */
  menuClick({ menuId, track }) {
    if (menuId !== "copyTitle") return {};
    if (!track.title) return { toast: "这首歌没有标题" };
    return { copyText: track.title, toast: "已复制歌名" };
  },
});
```

### 入口字段

`definePlugin` 的参数和返回值类型均为 `PluginDefinition`：

| 参数          | 类型                                          | 必填 | 说明                                                        |
| ------------- | --------------------------------------------- | :--: | ----------------------------------------------------------- |
| `id`          | `string`                                      |  是  | 插件唯一 ID，建议使用反向域名，例如 `org.example.music`     |
| `name`        | `string`                                      |  是  | 显示名称，1 至 160 个字符                                   |
| `description` | `string`                                      |  否  | 简介，最多 8192 个字符                                      |
| `author`      | `string`                                      |  否  | 作者，1 至 160 个字符                                       |
| `homepage`    | `string`                                      |  否  | 主页地址，使用 HTTP 或 HTTPS 链接                           |
| `updateUrl`   | `string`                                      |  否  | 检查更新时使用的 `.spkg` 直链，发布建议用 HTTPS             |
| `changelog`   | `string`                                      |  否  | 版本更新说明，最多 8192 个字符                              |
| `grant`       | `PluginGrant[]`                               |  否  | 申请的 [播放器权限](/plugins/host#grants)                   |
| `events`      | `PlaybackEventKind[]`                         |  否  | 在 `activate` 中要订阅的 [播放事件](/plugins/player#events) |
| `settings`    | `PluginSettingItem[]`                         |  否  | 插件自身的 [设置项](#settings)，最多 128 项                 |
| `menus`       | `PluginMenuItem[]`                            |  否  | 最多 64 个 [歌曲菜单](#menus)，需同时实现 `menuClick`       |
| `platforms`   | `(PlatformDefinition \| PlatformExtension)[]` |  否  | 最多 32 个 [平台声明](#platforms)，工具插件可省略           |
| `activate`    | `PluginDefinition["activate"]`                |  否  | [初始化插件](#activate)                                     |
| `deactivate`  | `PluginDefinition["deactivate"]`              |  否  | [释放资源](#deactivate)                                     |
| `menuClick`   | `PluginDefinition["menuClick"]`               |  否  | 声明菜单后必填，见 [处理点击](#menus)                       |

::: details 标识、键名和保留字约束
插件和平台 ID 最多 100 个字符，以小写字母开头，后续可使用小写字母、数字、`_` 和 `-`，分段用 `.` 且不能有空段。可用 `isPluginId(value)`、`isPlatformId(value)` 检查系统保留名。平台 ID 额外保留了 `local`、`streaming`、`plugin`、`auto`、`self`、`ttml`、`am`、`external` 和 `embedded`。

设置键、菜单 ID 和选项值为 1 至 100 个字符，可用大小写字母、数字、`_`、`-`、`.`，首字符不能是 `.`（避免使用对象原型上的属性名）。权限、事件、菜单 ID、同一作用域的设置键以及同一控件的选项值均不能重复。
:::

## 歌曲右键菜单 {#menus}

为曲目右键菜单添加自定义操作，需要在顶层声明 `grant: ["ui"]`。一个插件可声明多个菜单项，点击时统一进入 `menuClick`，通过 `request.menuId` 区分是哪一项被点击。

| 字段      | 类型       | 必填 | 说明                               |
| --------- | ---------- | :--: | ---------------------------------- |
| `id`      | `string`   |  是  | 点击时作为 `request.menuId` 回传   |
| `label`   | `string`   |  是  | 右键菜单中显示的文字               |
| `sources` | `string[]` |  否  | 最多 128 个来源 ID，省略时不限来源 |

### 处理点击

当用户点击插件注册的菜单项时，播放器会调用 `menuClick(request, context)`，单次调用超时为 15 秒。出于隐私保护，私有歌曲不会显示插件菜单。

| 参数             | 类型            | 必填 | 说明                                |
| ---------------- | --------------- | :--: | ----------------------------------- |
| `request.menuId` | `string`        |  是  | 当前点击的菜单 ID                   |
| `request.track`  | `Track`         |  是  | 用户右键选中的 [曲目](/types#track) |
| `context`        | `PluginContext` |  是  | 当前菜单请求的上下文                |

**返回值** `Promise<MenuClickRes> | MenuClickRes` — 无需播放器执行任何界面操作时返回 `{}`。完整示例见 [复制歌曲信息](/plugins/tools#copy)：

| 字段        | 类型     | 说明                                 |
| ----------- | -------- | ------------------------------------ |
| `copyText?` | `string` | 写入系统剪贴板，最多 8192 个字符     |
| `toast?`    | `string` | 显示提示信息，最多 240 个字符        |
| `openUrl?`  | `string` | 用系统默认浏览器打开 HTTP/HTTPS 地址 |

## 设置项 {#settings}

插件可以声明两类设置：顶层 `settings`（供插件自身使用，通过 [`context.getSetting`](/plugins/host#get-setting) 读取）和平台内的 `settings`（通过 [`context.settings.get`](/plugins/host#platform-settings) 读取）。两者都需要 `key`、`label`、`type` 和 `default`，并可用 `description?: string` 补充说明。

下面演示在 `menuClick` 中读取顶层开关设置，用户修改后下次点击立即生效：

```ts
settings: [{ key: "withArtist", type: "switch", label: "附带歌手名", default: true }],

/** 按本次点击时的设置生成文本 */
menuClick({ track }, context) {
  const artist = track.artists[0]?.name;
  const include = context.getSetting<boolean>("withArtist");
  return { copyText: include && artist ? `${track.title} - ${artist}` : track.title };
},
```

| 控件     | 写法                  | 说明                                                                         |
| -------- | --------------------- | ---------------------------------------------------------------------------- |
| `switch` | `default: true`       | 默认值为 `boolean`                                                           |
| `select` | `default: "hq"`       | `options` 为 1 至 128 个 `{ label, value }`，默认值为其中一个 `value` 字符串 |
| `number` | `default: 10, min: 1` | 仅插件设置。默认值为有限数字，可用 `min`、`max` 限定范围，包含边界           |
| `text`   | `default: ""`         | 仅插件设置。默认值为字符串，最多 8192 个字符，可设置 `placeholder`           |

### 平台设置

平台设置仅支持开关（`switch`）和单选（`select`）。可用 `parent` 引用前面声明的顶层开关（用于联动禁用），用 `beta: true` 显示测试标记，或配置 `confirm: { title, content }` 在切换前弹出确认框。若某选项会改变账号环境，可标记 `sessionScoped: true`，修改后播放器会重新校验会话。

在平台处理器中调用 `context.settings.get("quality")` 读取当前选中的 `value`（未修改时返回 `default`）：

```ts
{
  key: "quality",
  type: "select",
  label: "默认音质",
  default: "hq",
  options: [
    { label: "标准", value: "sq" },
    { label: "高品质", value: "hq" },
  ],
}
```

## 插件生命周期 {#lifecycle}

如果插件需要在后台持续监听切歌或播放状态变化，可以在顶层 `events` 声明事件名，并在 `activate` 中完成订阅。插件停用时，播放器会自动移除所有事件订阅，但插件自己创建的定时器、网络连接或文件监听需要在 `deactivate` 中清理。

```ts
import { definePlugin } from "@splayer/sdk";

let timer: ReturnType<typeof setTimeout> | undefined;

export default definePlugin({
  id: "org.example.history",
  name: "切歌日志",
  events: ["trackChange"],

  /** 订阅切歌事件，防抖后记录曲目标题 */
  activate(context) {
    context.player.on("trackChange", ({ track }) => {
      clearTimeout(timer);
      if (track) timer = setTimeout(() => context.log.info(track.title), 1000);
    });
  },

  /** 停用时取消尚未执行的定时器 */
  deactivate() {
    clearTimeout(timer);
  },
});
```

### 初始化插件 {#activate}

播放器首次加载插件时调用 `activate(context)`，每个插件实例生命周期内只调用一次。

| 参数      | 类型            | 必填 | 说明                                                              |
| --------- | --------------- | :--: | ----------------------------------------------------------------- |
| `context` | `PluginContext` |  是  | [宿主服务](/plugins/host#context) 和随插件实例一起失效的 `signal` |

**返回值** `void | Promise<void>` — 若返回 Promise，播放器会等待其完成，加载超时上限为 10 秒。

### 释放资源 {#deactivate}

插件停用或卸载时调用 `deactivate()`。在调用前，播放器会先中止 `activate` 传入的 `context.signal` 并清空事件监听。

**返回值** `void | Promise<void>`

## 平台注册 {#platforms}

在 `platforms` 中填写平台的 `id` 和 `name`，并在任一业务模块中实现至少一个方法。播放器将 `id` 作为 `source` 写入歌曲、歌单和播放历史。同一平台 ID 同时只能有一个主提供方生效

以下示例注册了一个名为 `demo` 的平台并实现单曲搜索（注意：即使没有匹配项，也要返回完整的分页结构，`items` 为空数组、`hasMore` 为 `false`）：

```ts
import { definePlugin } from "@splayer/sdk";

export default definePlugin({
  id: "org.example.music",
  name: "Demo Music",
  platforms: [
    {
      id: "demo",
      name: "Demo",
      search: {
        /** 按歌名匹配示例曲目 */
        tracks({ keyword, offset }, { platformId }) {
          const track = {
            id: "42",
            source: platformId,
            title: "雨后",
            artists: [],
            duration: 180000,
          };
          const matches = track.title.includes(keyword) ? [track] : [];
          return {
            items: matches.slice(offset),
            total: matches.length,
            nextOffset: matches.length,
            hasMore: false,
          };
        },
      },
    },
  ],
});
```

配置和方法放在同一个业务模块中。例如 `lyrics.formats` 和 `lyrics.get` 分别对应 `lyrics` 对象中的 `formats` 数组和 `get` 方法。完整示例见 [在线音源](/plugins/platform)

| 字段                     | 类型                | 用途                                                                |
| ------------------------ | ------------------- | ------------------------------------------------------------------- |
| `auth`                   | `PlatformAuth`      | [登录方式与账号标识](/plugins/account)                              |
| `settings`               | `PlatformSetting[]` | [平台设置，使用 `context.settings.get` 读取](/plugins/api#settings) |
| `account`                | `PlatformAccount`   | [自动签到开关和显示条件](/plugins/account)                          |
| `playback.qualities`     | `QualityLevel[]`    | [可选音质档位](/plugins/media#playback)                             |
| `playback.recordSetting` | `string`            | [控制听歌记录的开关键](/plugins/media#playback)                     |
| `lyrics.formats`         | `LyricFormat[]`     | [支持的歌词格式](/plugins/media#lyrics)                             |
| `lyrics.ttmlPrefix`      | `string`            | [TTML 索引前缀](/plugins/media#lyrics)                              |
| `comments.sorts`         | `CommentSort[]`     | [评论排序，首项为默认值](/plugins/media#comments)                   |
| `link.hosts`             | `string[]`          | [解析分享链接的主机名](/plugins/catalog#link-parse)                 |
| `link.protocols`         | `string[]`          | [自定义协议名，省略冒号](/plugins/catalog#link-parse)               |
| `recommend.radioModes`   | `RadioMode[]`       | [私人电台模式和场景](/plugins/discovery#recommendations)            |
| `utcOffset`              | `number`            | [平台与 UTC 相差的分钟数](/plugins/discovery#recommendations)       |
| `recommend.dailyHour`    | `number`            | [每日推荐的刷新小时，默认 0](/plugins/discovery#recommendations)    |

### 扩展已有平台

如果你不想接管整个平台，只想为已有平台补充封面、歌词或播放地址等能力，可以使用 [平台扩展](/plugins/extension)：在 `platforms` 中用 `target` 指定目标平台 ID，支持 [六项媒体能力](/plugins/extension#extensions)。注意同一个插件包内的 `id` 和 `target` 不能重复。

```ts
{
  target: "demo",
  cover: {
    /** 按目标平台的歌曲 ID 生成封面地址 */
    get({ track }) {
      if (!track.id) return null;
      return `https://music.example.org/covers/${encodeURIComponent(track.id)}.jpg`;
    },
  },
}
```

## 实现业务模块 {#modules}

所有平台方法的签名统一为 `(query, context) => result`，既可以同步返回，也可以返回 `Promise`。各接口文档的「参数」部分列出的是 `query` 对象的字段（`?` 表示可选）；如果某个接口不需要业务参数，第一个参数为 `undefined`，可写成 `status(_, context)`。

在 `definePlugin` 中直接编写方法时，TypeScript 会推断参数和返回值。拆分到独立文件时，可以为模块标注类型

::: code-group

```ts [src/audio.ts]
import type { PlatformPlayback } from "@splayer/sdk";

export const playback: PlatformPlayback = {
  /** 根据歌曲 ID 生成完整音频地址 */
  resolve({ track }) {
    return {
      url: `https://music.example.org/audio/${encodeURIComponent(track.id)}.mp3`,
      isTrial: false,
    };
  },
};
```

```ts [src/index.ts]
import { definePlugin } from "@splayer/sdk";
import { playback } from "./audio.js";

export default definePlugin({
  id: "org.example.audio",
  name: "Demo Audio",
  platforms: [{ id: "demo", name: "Demo", playback }],
});
```

:::

用 `PlatformInput` 和 `PlatformResult` 单独取出某个方法的参数和返回值类型

```ts
import type { PlatformInput, PlatformResult } from "@splayer/sdk";

type Resolve = { module: "playback"; method: "resolve" };
type Query = PlatformInput<Resolve>;
type Result = PlatformResult<Resolve>;
```

## 构建清单 {#manifest}

执行 `pnpm build` 时，SDK 会自动提取平台声明生成 `dist/manifest.json`，并将实现代码打包到 `dist/index.mjs`。清单中的单条 `platforms` 记录格式如下：

```json
{ "id": "demo", "name": "Demo", "capabilities": { "playback": ["resolve"] } }
```

| 自动生成的字段             | 来源                                                       |
| -------------------------- | ---------------------------------------------------------- |
| `version`                  | `package.json` 的 `version`，使用语义化版本号              |
| `apiVersion`               | SDK 自动写入的插件接口版本。播放器只加载接口版本一致的插件 |
| `entry`                    | 包根目录下的 ESM 入口，默认 `index.mjs`                    |
| `platforms[].capabilities` | 按模块列出已实现的方法，方法名按字母排序                   |
