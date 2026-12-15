import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Track } from "@shared/types/player";
const mocks = vi.hoisted(() => ({ toggle: vi.fn(), record: vi.fn() }));
vi.mock("@/stores/library", () => ({ useLibraryStore: () => ({}) }));
vi.mock("@/stores/user", () => ({
  useUserStore: () => ({
    isLoggedIn: true,
    isLikePending: () => false,
    isLiked: () => false,
    toggleLike: mocks.toggle,
  }),
}));
vi.mock("@/stores/settings", () => ({
  useSettingsStore: () => ({ system: { lastfm: { enabled: false } } }),
}));
vi.mock("@/stores/streaming", () => ({ useStreamingStore: () => ({}) }));
vi.mock("@/composables/useToast", () => ({
  toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() },
}));
vi.mock("@/i18n", () => ({ default: { global: { t: (key: string) => key } } }));
import { useFavorite } from "./useFavorite";
describe("网易云红心算法入口", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.toggle.mockResolvedValue(true);
    Object.assign(window, { api: { stats: { recordFavorite: mocks.record } } });
  });
  it.each(["Alg", undefined])("收藏入口透传当前曲算法 %s", async (algorithm) => {
    const track: Track = {
      id: "123",
      source: "netease",
      title: "心动",
      artists: [],
      duration: 1000,
      algorithm,
    };
    await useFavorite().toggle(track);
    expect(mocks.toggle).toHaveBeenCalledWith("123", algorithm);
  });
});
