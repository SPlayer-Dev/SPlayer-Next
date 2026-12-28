import type { MediaProvider, PlatformSnapshot } from "@shared/types/plugin";

let revision = 0;

/**
 * 为播放器、歌词和预载测试注入同一份平台清单
 * @param extensions - 各平台额外支持的媒体实现
 */
export const registerTestPlatforms = async (
  extensions: Record<string, MediaProvider[]> = {},
): Promise<void> => {
  const { initPlatforms } = await import("@/services/platform");
  const snapshot: PlatformSnapshot = {
    revision: ++revision,
    platforms: ["alpha", "beta", "gamma"].map((id, index) => ({
      id,
      name: id,
      instance: revision,
      pluginId: "test." + id,
      extensions: extensions[id] ?? [],
      options: {},
      hasSession: false,
      capabilities: [
        "playback.resolve",
        "search.tracks",
        "lyrics.search",
        "lyrics.get",
        "recommend.radio",
      ],
      lyrics: {
        formats: [(["yrc", "qrc", "krc"] as const)[index], "lrc"],
        ttmlPrefix: index < 2 ? id : undefined,
      },
    })),
  };
  Object.assign(window.api, {
    plugins: { platforms: async () => snapshot, onPlatforms: () => () => {} },
  });
  await initPlatforms();
};
