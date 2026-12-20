import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Track } from "@shared/types/player";

const mocks = vi.hoisted(() => ({
  status: { heartMode: true, heartModeSeedId: "a", repeatMode: "list" },
  user: {
    isLoggedIn: true,
    likedPlaylistId: "456",
    likedPlaylistTracks: [] as Track[],
    likedSongIds: new Set(["a", "b"]),
    profile: { userId: 123 },
  },
  fetch: vi.fn(),
  playHeart: vi.fn(),
  playFrom: vi.fn(),
  info: vi.fn(),
  warning: vi.fn(),
  close: vi.fn(),
  current: { id: "a", source: "netease" } as Track | null,
}));
vi.mock("@/stores/user", () => ({ useUserStore: () => mocks.user }));
vi.mock("@/stores/status", () => ({ useStatusStore: () => mocks.status }));
vi.mock("@/stores/media", () => ({
  useMediaStore: () => ({ track: mocks.current }),
}));
vi.mock("@/apis/recommend/netease", () => ({ fetchHeartModeList: mocks.fetch }));
vi.mock("@/core/player", () => ({ playHeartMode: mocks.playHeart, playFrom: mocks.playFrom }));
vi.mock("vue-i18n", () => ({ useI18n: () => ({ t: (key: string) => key }) }));
vi.mock("@/composables/useToast", () => ({
  toast: {
    info: mocks.info,
    warning: mocks.warning,
    success: vi.fn(),
    loading: () => ({ close: mocks.close }),
  },
}));

import { useHeartMode } from "./useHeartMode";

/**
 * 构造用于种子切换的轻量曲目
 * @param id - 网易云曲目 ID
 * @returns 测试曲目
 */
const track = (id: string): Track => ({
  id,
  source: "netease",
  title: id,
  artists: [],
  duration: 1000,
});

describe("心动模式种子切换", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.status.heartMode = true;
    mocks.status.heartModeSeedId = "a";
    mocks.current = track("a");
    mocks.user.likedPlaylistTracks = [track("a"), track("b")];
    mocks.fetch.mockReset();
    mocks.fetch.mockResolvedValue([track("rcmd")]);
  });

  it.each([undefined, track("a")])("已在心动模式时无种子或同种子只提示", async (seed) => {
    await useHeartMode().enterHeartMode(seed);
    expect(mocks.info).toHaveBeenCalledWith("player.heartMode.already");
    expect(mocks.fetch).not.toHaveBeenCalled();
    expect(mocks.playHeart).not.toHaveBeenCalled();
  });

  it("显式新种子重开一轮，并传递喜欢歌单来源", async () => {
    await useHeartMode().enterHeartMode(track("b"));
    expect(mocks.fetch).toHaveBeenCalledWith(
      "b",
      "456",
      expect.objectContaining({ type: "fromPlayOne" }),
    );
    expect(mocks.playHeart).toHaveBeenCalledWith([track("rcmd")], track("b"), "456");
    expect(mocks.info).not.toHaveBeenCalled();
  });

  it("新种子请求失败时保留当前心动会话和原始快照", async () => {
    mocks.fetch.mockRejectedValue(new Error("network"));
    await useHeartMode().enterHeartMode(track("b"));
    expect(mocks.status.heartMode).toBe(true);
    expect(mocks.status.heartModeSeedId).toBe("a");
    expect(mocks.playFrom).not.toHaveBeenCalled();
    expect(mocks.playHeart).not.toHaveBeenCalled();
    expect(mocks.close).toHaveBeenCalled();
  });

  it.each([true, false])("普通模式当前网易云曲进入，显式播放全部=%s", async (fromPlayAll) => {
    mocks.status.heartMode = false;
    await useHeartMode().enterHeartMode(undefined, { fromPlayAll });
    expect(mocks.fetch.mock.calls[0][2].type).toBe(fromPlayAll ? "fromPlayAll" : "fromPlayOne");
  });

  it("没有当前网易云曲时随机选喜欢歌曲并使用 fromPlayAll", async () => {
    mocks.status.heartMode = false;
    mocks.current = null;
    await useHeartMode().enterHeartMode();
    expect(mocks.fetch.mock.calls[0][2].type).toBe("fromPlayAll");
  });

  it("显式喜欢页播放全部可重开已有心动会话", async () => {
    await useHeartMode().enterHeartMode(undefined, { fromPlayAll: true });
    expect(mocks.fetch.mock.calls[0][2].type).toBe("fromPlayAll");
    expect(mocks.playHeart).toHaveBeenCalled();
  });
});
