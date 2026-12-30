import { definePlugin } from "@splayer/sdk";

export default definePlugin({
  id: "org.example.plugin",
  name: "复制歌曲信息",
  grant: ["ui"],
  events: ["trackChange"],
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

  /** 显示当前曲目，跳过空队列和私有曲目 */
  activate(context) {
    context.player.on("trackChange", async ({ track }) => {
      if (!track?.title.trim()) return;
      await context.notify(track.title.trim().slice(0, 1000));
    });
  },
});
