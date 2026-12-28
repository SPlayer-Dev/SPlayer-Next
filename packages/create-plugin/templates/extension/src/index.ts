import { definePlugin } from "@splayer/sdk";

export default definePlugin({
  id: "org.example.plugin",
  name: "我的平台扩展",
  platforms: [
    // 取消下方注释，填写目标平台 ID 并实现至少一项扩展能力
    // 按需添加 playback、lyrics 或 cover 模块
    // {
    //   target: "", // 与目标平台歌曲的 source 一致
    // },
  ],
});
