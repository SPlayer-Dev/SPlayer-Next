import { beforeEach, describe, expect, it, vi } from "vitest";
import type { LyricMatchResult } from "@shared/types/lyrics";
import type { Track } from "@shared/types/player";

const mocks = vi.hoisted(() => ({
  musicU: "session-a",
  callNetease: vi.fn(),
  cacheStore: new Map<string, LyricMatchResult>(),
  prefetchTTML: vi.fn(),
  warn: vi.fn(),
}));

vi.mock("@main/apis/netease", () => ({
  callNetease: mocks.callNetease,
  getNeteaseCookies: () => (mocks.musicU ? { MUSIC_U: mocks.musicU } : {}),
}));

vi.mock("@main/database/lyricCache", () => ({
  withLyricCache: async (
    platform: string,
    platformId: string,
    fetcher: () => Promise<LyricMatchResult | null>,
  ) => {
    const key = `${platform}:${platformId}`;
    const hit = mocks.cacheStore.get(key);
    if (hit) return hit;
    const result = await fetcher();
    if (result) mocks.cacheStore.set(key, result);
    return result;
  },
}));

vi.mock("@main/database/lyricMatchCache", () => ({
  buildFingerprint: vi.fn(() => "fp"),
  getMatchedId: vi.fn(() => null),
  setMatchedId: vi.fn(),
}));

vi.mock("@main/utils/logger", () => ({
  coreLog: { info: vi.fn(), warn: mocks.warn },
}));

vi.mock("./ttml", () => ({
  prefetchTTML: mocks.prefetchTTML,
}));

let neteaseLyric: typeof import("./netease");

const makeTrack = (partial: Partial<Track> = {}): Track => ({
  id: "2735264506",
  source: "netease",
  title: "愛と呼ばせてよ",
  artists: [{ name: "Epic Kawaii Addiction" }],
  duration: 169_000,
  ...partial,
});

beforeEach(async () => {
  vi.resetModules();
  vi.resetAllMocks();
  mocks.musicU = "session-a";
  mocks.cacheStore.clear();
  neteaseLyric = await import("./netease");
});

describe("parseNeteaseLyricBody", () => {
  it("解析官方结构化歌词，保持 yrc 与 ytlrc 优先", () => {
    const result = neteaseLyric.parseNeteaseLyricBody({
      code: 200,
      lrc: { lyric: "[00:01.00]普通歌词" },
      tlyric: { lyric: "[00:01.00]普通翻译" },
      yrc: { lyric: "[1000,1000](1000,500,0)逐字" },
      ytlrc: { lyric: "[00:01.00]逐字翻译" },
      yromalrc: { lyric: "[00:01.00]romaji" },
    });

    expect(result).toEqual({
      platform: "netease",
      format: "yrc",
      content: "[1000,1000](1000,500,0)逐字",
      translation: "[00:01.00]逐字翻译",
      translationFormat: "lrc",
      romaji: "[00:01.00]romaji",
      romajiFormat: "lrc",
    });
  });

  it("兼容云盘歌词直接返回字符串字段", () => {
    const result = neteaseLyric.parseNeteaseLyricBody({
      code: 200,
      lrc: "[00:00.800]絶望の色とりどりの世界で",
      tlyric: "[00:00.800]在绝望色彩斑斓的世界里",
    });

    expect(result).toEqual({
      platform: "netease",
      format: "lrc",
      content: "[00:00.800]絶望の色とりどりの世界で",
      translation: "[00:00.800]在绝望色彩斑斓的世界里",
      translationFormat: "lrc",
      romaji: undefined,
      romajiFormat: undefined,
    });
  });

  it("官方空歌词、无歌词标记或非 200 响应均返回 null", () => {
    expect(neteaseLyric.parseNeteaseLyricBody({ code: 200, lrc: { lyric: "" } })).toBeNull();
    expect(
      neteaseLyric.parseNeteaseLyricBody({
        code: 200,
        nolyric: true,
        lrc: { lyric: "[00:00.00]纯音乐" },
      }),
    ).toBeNull();
    expect(
      neteaseLyric.parseNeteaseLyricBody({ code: 200, uncollected: true, lrc: { lyric: "" } }),
    ).toBeNull();
    expect(neteaseLyric.parseNeteaseLyricBody({ code: 404, lrc: "[00:00.00]x" })).toBeNull();
  });
});

describe("getByPlatformId 云盘歌词回退", () => {
  it("官方歌词存在时优先使用官方歌词，不请求云盘接口", async () => {
    mocks.callNetease.mockResolvedValueOnce({
      status: 200,
      body: { code: 200, lrc: { lyric: "[00:01.00]官方歌词" } },
    });

    const result = await neteaseLyric.getByPlatformId(
      "2735264506",
      false,
      makeTrack({ cloud: true }),
    );

    expect(result?.content).toBe("[00:01.00]官方歌词");
    expect(mocks.callNetease).toHaveBeenCalledTimes(1);
    expect(mocks.callNetease).toHaveBeenCalledWith("lyric_new", { id: "2735264506" });
  });

  it("官方歌词缺失时，NCM 云盘歌曲回退至云盘歌词并按用户隔离缓存", async () => {
    mocks.callNetease.mockImplementation(async (name: string, params?: Record<string, unknown>) => {
      if (name === "lyric_new") {
        return { status: 200, body: { code: 200, lrc: { lyric: "" } } };
      }
      if (name === "user_account") {
        return { status: 200, body: { code: 200, account: { id: 82537183 } } };
      }
      if (name === "cloud_lyric_get") {
        expect(params).toEqual({ uid: "82537183", sid: "2735264506" });
        return { status: 200, body: { code: 200, lrc: "[00:00.800]絶望の色とりどりの世界で" } };
      }
      throw new Error(`unexpected api: ${name}`);
    });

    const result = await neteaseLyric.getByPlatformId(
      "2735264506",
      false,
      makeTrack({ cloud: true }),
    );

    expect(result).toEqual({
      platform: "netease",
      format: "lrc",
      content: "[00:00.800]絶望の色とりどりの世界で",
      translation: undefined,
      translationFormat: undefined,
      romaji: undefined,
      romajiFormat: undefined,
    });
    expect(mocks.cacheStore.has("netease:cloud:82537183:2735264506")).toBe(true);
  });

  it("切换 NCM 账号后重新解析 uid 且不复用旧账号的云盘歌词缓存", async () => {
    mocks.callNetease.mockImplementation(async (name: string) => {
      if (name === "lyric_new") {
        return { status: 200, body: { code: 200, lrc: { lyric: "" } } };
      }
      if (name === "user_account") {
        const uid = mocks.musicU === "session-a" ? 1001 : 2002;
        return { status: 200, body: { code: 200, account: { id: uid } } };
      }
      if (name === "cloud_lyric_get") {
        const text = mocks.musicU === "session-a" ? "[00:01.00]账号A歌词" : "[00:01.00]账号B歌词";
        return { status: 200, body: { code: 200, lrc: text } };
      }
      throw new Error(`unexpected api: ${name}`);
    });

    const resA = await neteaseLyric.getByPlatformId(
      "2735264506",
      false,
      makeTrack({ cloud: true }),
    );
    mocks.musicU = "session-b";
    const resB = await neteaseLyric.getByPlatformId(
      "2735264506",
      false,
      makeTrack({ cloud: true }),
    );

    expect(resA?.content).toBe("[00:01.00]账号A歌词");
    expect(resB?.content).toBe("[00:01.00]账号B歌词");
    expect(mocks.cacheStore.has("netease:cloud:1001:2735264506")).toBe(true);
    expect(mocks.cacheStore.has("netease:cloud:2002:2735264506")).toBe(true);
  });

  it("非云盘曲目或手动匹配其他歌曲 id 时不回退云盘歌词", async () => {
    mocks.callNetease.mockResolvedValue({
      status: 200,
      body: { code: 200, lrc: { lyric: "" } },
    });

    await neteaseLyric.getByPlatformId("2735264506", false, makeTrack({ cloud: false }));
    await neteaseLyric.getByPlatformId(
      "999999",
      false,
      makeTrack({ cloud: true, id: "2735264506" }),
    );

    expect(mocks.callNetease.mock.calls.every(([name]) => name === "lyric_new")).toBe(true);
  });
});
