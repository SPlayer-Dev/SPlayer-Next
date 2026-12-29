import { definePlugin } from "@splayer/sdk";

export default definePlugin({
  id: "org.example.plugin",
  name: "我的平台扩展",
  platforms: [
    // 取消下方注释，填写目标平台 ID 并实现至少一项扩展能力
    // 按需添加 playback、lyrics 或 cover 模块
    // 方法内使用 context.fetch(url, options)，自动跟随播放器代理和任务取消
    // {
    //   target: "", // 与目标平台歌曲的 source 一致
    // },
  ],
});
