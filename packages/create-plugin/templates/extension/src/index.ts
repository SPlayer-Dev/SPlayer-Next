import { definePlugin } from "@splayer/sdk";

export default definePlugin({
  id: "org.example.plugin",
  name: "我的平台扩展",
  platforms: [
    // 取消下方注释，填写目标平台 ID 并实现至少一项扩展能力
    // {
    //   target: "", // 与目标平台歌曲的 source 一致
    //   handlers: {
    //     // 可扩展的能力见 @splayer/sdk 的 EXTENSION_CAPABILITIES
    //   },
    // },
  ],
});
