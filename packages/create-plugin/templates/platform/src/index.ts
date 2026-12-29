import { definePlugin } from "@splayer/sdk";

export default definePlugin({
  id: "org.example.plugin",
  name: "我的音源",
  platforms: [
    // 取消下方注释，填写平台信息并实现至少一项能力
    // 方法内使用 context.fetch(url, options)，自动跟随播放器代理和任务取消
    // {
    // 在平台对象中添加 search、playback 等模块，SDK 会自动收集模块中的方法
    //   id: "", // 平台唯一标识，发布后保持不变
    //   name: "", // 播放器中显示的平台名称
    // },
  ],
});
