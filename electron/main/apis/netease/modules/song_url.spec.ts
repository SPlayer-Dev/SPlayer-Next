import { describe, expect, it, vi } from "vitest";
import { OS_MAP } from "../core/config";
import songUrl from "./song_url";

describe("NCM 播放地址", () => {
  it("杜比音质请求 MP4，服务端降级时保留实际音质", async () => {
    const response = {
      status: 200,
      body: { code: 200, data: [{ id: 1, level: "exhigh", type: "mp3" }] },
      cookie: [],
    };
    const request = vi.fn().mockResolvedValue(response);
    const cookie = { os: "linux", MUSIC_U: "test-session" };
    const result = await songUrl({ id: 1, level: "dolby", cookie }, request);
    expect(cookie.os).toBe("linux");

    expect(request).toHaveBeenCalledWith(
      "/api/song/enhance/player/url/v1",
      { ids: "[1]", level: "dolby", encodeType: "mp4" },
      expect.objectContaining({
        crypto: "eapi",
        cookie: { ...OS_MAP.pc, MUSIC_U: "test-session" },
      }),
    );
    expect(result).toEqual(response);
  });

  it("解析字符串会话并保留显式指定的请求协议", async () => {
    const request = vi.fn();
    const query = { id: 1, level: "dolby", cookie: "MUSIC_U=test-session" };
    await songUrl(query, request);
    expect(request.mock.calls[0][2].cookie).toEqual({ ...OS_MAP.pc, MUSIC_U: "test-session" });
    await songUrl({ ...query, crypto: "xeapi" }, request);
    expect(request.mock.calls[1][2]).toMatchObject({ crypto: "xeapi", cookie: query.cookie });
  });

  it.each([
    [undefined, { level: "exhigh", encodeType: "flac" }],
    ["hires", { level: "hires", encodeType: "flac" }],
    ["sky", { level: "sky", encodeType: "flac", immerseType: "c51" }],
    ["vivid", { level: "vivid", encodeType: "mp3" }],
  ] as const)("保留已有音质 %s 的批量请求参数", async (level, expected) => {
    const request = vi.fn();
    await songUrl({ ids: "1,2", level }, request);
    expect(request.mock.calls[0][2].crypto).toBe("xeapi");
    expect(request.mock.calls[0][1]).toEqual({ ids: "[1,2]", ...expected });
  });
});
