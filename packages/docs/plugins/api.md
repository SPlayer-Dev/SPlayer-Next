# 宿主服务

菜单处理器的第二个参数和 `activate` 的第一个参数是 `PluginContext`。补充能力使用 `ExtensionContext`，在插件服务的基础上提供目标 `platformId`。主平台的 `PlatformContext` 另含本平台的设置、会话、网页服务和进度通道

## 权限

在包的 `grant` 数组中填写实际需要的服务。用户可在播放器里撤回授权，调用方应当处理拒绝结果

| 权限      | 服务                                                                                      |
| --------- | ----------------------------------------------------------------------------------------- |
| `network` | `context.request`、`context.music.searchOnline`                                           |
| `library` | `context.music.searchLibrary`                                                             |
| `control` | 通过 `context.player` 查询状态、读取队列和控制播放                                        |
| `ui`      | 歌曲菜单和 `context.notify` 系统通知                                                      |
| `web`     | 平台通过 `context.web.login` 打开登录窗口，或通过 `context.web.evaluate` 执行临时网页任务 |

这些开关控制宿主接口。插件仍能直接使用 Node.js 的文件系统和网络模块

## 网络与取消

`await context.request(url, options)` 支持 HTTP 和 HTTPS，返回 `status`、`headers` 和 `body`。方法为 `GET` 或 `POST`，响应类型为 `text`、`json` 或 `arraybuffer`。检查状态码和响应结构后再取值。超时默认 15 秒，最大 60 秒，外层业务请求可能更早结束

自行使用 `fetch` 等方法时传递 `context.signal`。请求取消后停止重试与后续处理。`context.proxy` 提供当前代理地址，直连时为空。通过 `context.music.searchOnline` 查询时要指定另一个插件提供的平台，避免递归调用本包

## 设置和保存

- `context.getSetting(key)` 读取插件级设置。可用类型为 `switch`、`text`、`number` 和 `select`。只在 `activate` 中使用 `onSettingChange(key, handler)` 注册变更回调
- `context.settings.get(key)` 读取本次请求的[平台设置](/plugins/platform)，不同平台使用各自的声明
- `context.storage` 按插件 ID 保存普通 JSON 数据，提供异步的 `get`、`set`、`remove` 和 `keys`。读取不存在的键返回 `null`。账号凭据使用平台会话
- `context.log` 提供 `debug`、`info`、`warn` 和 `error`。记录操作名与故障类别，避免输出凭据、完整请求和用户资料

## 歌曲菜单 {#menus}

把以下示例作为独立的 `src/index.ts`。点击菜单时，播放器把 `menuId` 和曲目交给 `menuClick`，根据返回的 `copyText`、`toast` 或 `openUrl` 执行界面操作

```ts
import { definePlugin } from "@splayer/sdk";

export default definePlugin({
  id: "org.example.title",
  name: "Copy title",
  grant: ["ui"],
  settings: [{ key: "artist", label: "Include artist", type: "switch", default: true }],
  menus: [{ id: "copy", label: "Copy track title" }],
  /** 将选中的公开曲目转换为可复制的标题 */
  async menuClick({ track }, context) {
    const artists = track.artists.map((item) => item.name).join(" / ");
    const prefix = context.getSetting<boolean>("artist") && artists ? artists + " - " : "";
    return { copyText: prefix + track.title };
  },
});
```

可用菜单项的 `sources` 限定曲目来源。私有曲目不会传给菜单处理器
