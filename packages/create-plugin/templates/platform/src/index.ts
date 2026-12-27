import { definePlugin } from "@splayer/sdk";

export default definePlugin({
  id: "org.example.plugin",
  name: "我的音源",
  platforms: [
    // 取消下方注释，填写平台信息并实现至少一项能力
    // {
    //   id: "", // 平台唯一标识，发布后保持不变
    //   name: "", // 播放器中显示的平台名称
    //   handlers: {
    //     // 在这里实现平台支持的能力，方法签名见 @splayer/sdk 的 PlatformActions
    //   },
    // },
  ],
});
