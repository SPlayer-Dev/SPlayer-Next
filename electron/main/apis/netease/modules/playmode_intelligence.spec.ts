import { describe, expect, it, vi } from "vitest";
import playmode from "./playmode_intelligence";

describe("心动列表五个业务字段", () => {
  it("忽略旧调用方传入的 starPlaylist 与 uid", async () => {
    const request = vi.fn().mockResolvedValue({ status: 200, body: { code: 200 }, cookie: [] });
    await playmode(
      {
        id: "1",
        pid: "2",
        sid: "3",
        type: "fromPlayAll",
        count: 40,
        starPlaylist: [{ id: 1 }],
        uid: 123,
      },
      request,
    );
    expect(request).toHaveBeenCalledWith(
      "/api/playmode/intelligence/list",
      { songId: "1", type: "fromPlayAll", playlistId: "2", startMusicId: "3", count: 40 },
      expect.any(Object),
    );
  });
});
