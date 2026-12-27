# 工具插件

在歌曲右键菜单中添加操作、监听换歌或调整播放队列。工具插件可以省略 `platforms`

每个示例都是独立的 `src/index.ts`。用对应的插件 ID 创建项目

```bash
pnpm dlx @splayer/sdk@next create org.example.copy
cd org.example.copy
pnpm install
```

## 复制歌曲信息 {#copy}

通过 [`menus` 和 `menuClick`](/plugins/api#menus) 为歌曲添加右键菜单。使用 `ui` 权限，剪贴板写入和提示由播放器完成

```ts
import { definePlugin } from "@splayer/sdk";

export default definePlugin({
  id: "org.example.copy",
  name: "复制歌曲信息",
  grant: ["ui"],
  settings: [
    {
      key: "withArtist",
      type: "switch",
      label: "附带歌手名",
      default: true,
    },
  ],
  menus: [{ id: "copy", label: "复制歌曲信息" }],

  /** 按当前设置拼接剪贴板内容 */
  menuClick({ track }, context) {
    const artists = track.artists.map((artist) => artist.name).join(" / ");
    const include = context.getSetting<boolean>("withArtist");
    const text = include && artists ? `${artists} - ${track.title}` : track.title;
    return { copyText: text, toast: "已复制歌曲信息" };
  },
});
```

每次点击都读取 [`getSetting`](/plugins/host#get-setting) 的当前值，无需为这个开关注册监听器。提供多个菜单时，用 `menuClick` 第一个参数中的 `menuId` 区分操作

## 切歌通知 {#notifications}

在 `events` 中声明 [`trackChange`](/plugins/player#track-change)，在 `activate` 中订阅。[系统通知](/plugins/host#notify) 需要 `ui` 权限，订阅事件无需 `control`

```ts
import { definePlugin } from "@splayer/sdk";

export default definePlugin({
  id: "org.example.notify",
  name: "切歌通知",
  grant: ["ui"],
  events: ["trackChange"],

  /** 显示当前曲目，跳过空队列和私有曲目 */
  activate(context) {
    context.player.on("trackChange", async ({ track }) => {
      if (!track?.title.trim()) return;
      await context.notify(track.title.trim().slice(0, 1000));
    });
  },
});
```

启用时播放器会推送一次当前状态，之后在切歌时推送。插件停用时，播放器自动移除订阅。自建的定时器、文件监听或网络连接需要在 [`deactivate`](/plugins/api#deactivate) 中关闭

## 下一首播放同歌手歌曲 {#queue}

用 `sources: ["local"]` 将菜单限定为本地歌曲。`library` 权限用于 [搜索本地曲库](/plugins/host#search-library)，`control` 权限用于 [插入下一首](/plugins/player#add-to-queue)

```ts
import { definePlugin } from "@splayer/sdk";

export default definePlugin({
  id: "org.example.next",
  name: "同歌手下一首",
  grant: ["ui", "library", "control"],
  menus: [{ id: "next", label: "下一首播放同歌手歌曲", sources: ["local"] }],

  /** 从本地曲库选出同一歌手的另一首歌曲 */
  async menuClick({ track }, { music, player }) {
    const name = track.artists[0]?.name.trim();
    if (!name) return { toast: "这首歌没有歌手信息" };

    const { tracks } = await music.searchLibrary(name.slice(0, 200), 50);
    const next = tracks.find((item) => {
      if (item.id === track.id) return false;
      return item.artists.some((artist) => artist.name.trim() === name);
    });
    if (!next) return { toast: "未找到同歌手的其他歌曲" };

    await player.addToQueue([next], "next");
    return { toast: `下一首播放 ${next.title}` };
  },
});
```

用当前歌曲的第一位歌手搜索，取前 50 条中歌手名完全匹配的另一首歌

## 打包与安装 {#pack}

```bash
pnpm check
pnpm run pack
```

[安装生成的 `.spkg`](/plugins/#install) 后，在 **插件详情 → 播放器权限** 中检查示例所需的权限。多个功能也可以合并到一个 `definePlugin` 中，共用一份 `grant`、一个 `activate` 和一个 `menuClick`
