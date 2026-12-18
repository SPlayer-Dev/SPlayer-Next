import { beforeEach, describe, expect, it, vi } from "vitest";
import { mount } from "@vue/test-utils";
import type { Track } from "@shared/types/player";
const mocks = vi.hoisted(() => ({
  status: { likedPageTab: "online", heartMode: true },
  enter: vi.fn(),
  play: vi.fn(),
  tracks: [] as Track[],
}));
vi.mock("@/stores/status", () => ({ useStatusStore: () => mocks.status }));
vi.mock("@/stores/user", () => ({
  useUserStore: () => ({
    isLoggedIn: true,
    likedPlaylistId: "456",
    likedPlaylistTracks: mocks.tracks,
    ensureLikedPlaylist: vi.fn(),
  }),
}));
vi.mock("@/stores/library", () => ({
  useLibraryStore: () => ({ initialized: true, tracks: mocks.tracks, likedOrderedIds: ["1"] }),
}));
vi.mock("@/composables/useHeartMode", () => ({
  useHeartMode: () => ({ enterHeartMode: mocks.enter }),
}));
vi.mock("@/core/player", () => ({ playFrom: mocks.play }));
vi.mock("vue-i18n", () => ({ useI18n: () => ({ t: (key: string) => key }) }));
vi.mock("@/components/list/SongList.vue", () => ({
  default: { name: "SongList", props: ["items", "playTrack"], template: "<div />" },
}));
import Liked from "./Liked.vue";
describe("喜欢页播放入口", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.status.likedPageTab = "online";
    mocks.status.heartMode = true;
    mocks.tracks = [{ id: "1", source: "netease", title: "喜欢", artists: [], duration: 1000 }];
  });
  it.each([
    ["online", true],
    ["online", false],
    ["local", true],
  ] as const)("%s tab 心动=%s 的播放全部与单曲入口", async (tab, heart) => {
    mocks.status.likedPageTab = tab;
    mocks.status.heartMode = heart;
    const wrapper = mount(Liked, {
      global: {
        stubs: {
          SButton: { template: "<button><slot/></button>" },
          SInput: true,
          STabs: true,
          SDropdownMenu: { template: "<div><slot name='trigger'/></div>" },
        },
      },
    });
    await wrapper
      .findAll("button")
      .find((button) => button.text() === "common.playAll")!
      .trigger("click");
    const songList = wrapper.findComponent({ name: "SongList" });
    if (tab === "online" && heart) {
      expect(mocks.enter).toHaveBeenCalledWith(undefined, { fromPlayAll: true });
      expect(mocks.play).not.toHaveBeenCalled();
      expect(songList.props("playTrack")).toBe(mocks.enter);
    } else {
      expect(mocks.play).toHaveBeenCalled();
      expect(mocks.enter).not.toHaveBeenCalled();
      expect(songList.props("playTrack")).toBeUndefined();
    }
    wrapper.unmount();
  });
});
