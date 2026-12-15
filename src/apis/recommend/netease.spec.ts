import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Track } from "@shared/types/player";

const mocks = vi.hoisted(() => ({ fetch: vi.fn() }));
vi.mock("@/apis/netease", () => ({ netease: { playmode_intelligence: mocks.fetch } }));
import { fetchHeartModeList } from "./netease";

describe("心动列表本地补全与业务参数", () => {
  beforeEach(() => vi.clearAllMocks());
  it("完整喜欢歌单只用于补全空 songInfo，不发给服务端", async () => {
    const liked: Track = {
      id: "123",
      source: "netease",
      title: "喜欢歌曲",
      artists: [],
      duration: 1000,
      algorithm: "Old",
      recommended: true,
    };
    mocks.fetch.mockResolvedValue({
      data: [
        { id: 123, songInfo: null, recommended: false, alg: "New" },
        {
          id: 456,
          songInfo: { id: 456, name: "推荐曲", ar: [], dt: 1000 },
          recommended: true,
          alg: "AI",
        },
        { id: 789, songInfo: null },
      ],
    });
    const result = await fetchHeartModeList("123", "99", {
      type: "fromPlayAll",
      count: 20,
      startMusicId: "1",
      starPlaylist: [liked],
    });
    expect(mocks.fetch).toHaveBeenCalledWith({
      id: "123",
      pid: "99",
      type: "fromPlayAll",
      count: 20,
      sid: "1",
    });
    expect(result).toHaveLength(2);
    expect(result[0]).toMatchObject({
      id: "123",
      title: "喜欢歌曲",
      recommended: false,
      algorithm: "New",
    });
    expect(result[1]).toMatchObject({ id: "456", recommended: true, algorithm: "AI" });
    expect(liked.algorithm).toBe("Old");
  });
});
