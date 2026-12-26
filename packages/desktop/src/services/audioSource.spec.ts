import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Track } from "@splayer/sdk";
import type { KGCloudTrack } from "@shared/types/platform/kugou";
import { ErrorCode } from "@shared/types/errors";

const mocks = vi.hoisted(() => ({
  netease: vi.fn(),
  qqmusic: vi.fn(),
  kugou: vi.fn(),
  error: vi.fn(),
  lookup: vi.fn(),
  cacheLookup: vi.fn(),
  cacheFetch: vi.fn(),
  settings: {
    player: { songLevel: "hq", allowTrialPlay: false, multiSource: false },
    system: { cache: { songCache: { enabled: false } } },
  },
}));
vi.mock("@/stores/settings", () => ({
  useSettingsStore: () => mocks.settings,
}));
vi.mock("@/stores/plugins", () => ({ usePluginsStore: () => ({ list: [] }) }));
vi.mock("@/stores/account", () => ({ useAccountStore: () => ({ getProfile: () => null }) }));
vi.mock("@/services/platform/adapters/netease/playback", () => ({
  resolveNeteaseUrl: mocks.netease,
  resolveNeteaseDownloadUrl: vi.fn(),
}));
vi.mock("@/services/platform/adapters/qqmusic/playback", () => ({
  resolveQQMusicUrl: mocks.qqmusic,
  resolveQQMusicDownloadUrl: vi.fn(),
}));
vi.mock("@/services/platform/adapters/kugou/playback", () => ({ resolveKugouUrl: mocks.kugou }));
vi.mock("@/utils/errors", () => ({ handleError: mocks.error }));
import { resolveTrackSource } from "./audioSource";
import { resolveDownloadSource } from "./download/source";

beforeEach(() => {
  vi.clearAllMocks();
  mocks.lookup.mockReset().mockResolvedValue(null);
  mocks.cacheLookup.mockReset().mockResolvedValue(null);
  mocks.settings.player.songLevel = "hq";
  mocks.settings.player.allowTrialPlay = false;
  mocks.settings.player.multiSource = false;
  mocks.settings.system.cache.songCache.enabled = false;
  Object.assign(window, {
    api: {
      download: { lookup: mocks.lookup },
      cache: { song: { lookup: mocks.cacheLookup, fetch: mocks.cacheFetch } },
    },
  });
});

it("换源后按实际歌曲和音质读取缓存，保留匹配结果", async () => {
  mocks.settings.player.multiSource = true;
  mocks.settings.system.cache.songCache.enabled = true;
  mocks.cacheLookup.mockResolvedValue("cached.mp3");
  const track: Track = { id: "1", title: "A", source: "netease", artists: [], duration: 1000 };
  const preferredTrack = { ...track, source: "qqmusic" as const, id: "2" };
  const result = await resolveTrackSource(track, { preferredTrack });
  expect(mocks.cacheLookup).toHaveBeenCalledWith("o:qqmusic:v2:guest:0:2::hq");
  expect(result).toMatchObject({
    source: "cached.mp3",
    fromCache: true,
    matchedTrack: preferredTrack,
  });
  expect(mocks.qqmusic).not.toHaveBeenCalled();
});

it("QM 降级返回的完整音频只缓存到实际档位", async () => {
  mocks.settings.player.songLevel = "hi-res";
  mocks.settings.system.cache.songCache.enabled = true;
  const url = "https://qm.test/audio.ogg";
  mocks.qqmusic.mockResolvedValueOnce({ available: true, isTrial: false, url, level: "sq" });
  const result = await resolveTrackSource({
    id: "song",
    mediaId: "media",
    source: "qqmusic",
    title: "QM",
    artists: [],
    duration: 1000,
  });
  await result?.cacheRequest?.();
  expect(mocks.cacheLookup).toHaveBeenCalledWith("o:qqmusic:v2:guest:0:song:media:hi-res");
  expect(mocks.cacheFetch).toHaveBeenCalledWith(
    "o:qqmusic:v2:guest:0:song:media:sq",
    "qqmusic",
    url,
    undefined,
  );
});

it("KG 私人云盘仅播放当前账号返回的原文件，失效后不复用缓存或换源", async () => {
  const track: KGCloudTrack = {
    id: "cloud:" + "a".repeat(64),
    source: "kugou",
    cloud: true,
    cloudPage: 1,
    title: "private",
    artists: [],
    duration: 1000,
  };
  mocks.settings.player.multiSource = true;
  mocks.settings.system.cache.songCache.enabled = true;
  mocks.lookup.mockResolvedValue("local.mp3");
  mocks.cacheLookup.mockResolvedValue("cached.mp3");
  mocks.kugou
    .mockResolvedValueOnce({ available: true, url: "https://kg.test/original", isTrial: false })
    .mockResolvedValueOnce({ available: false, errorCode: ErrorCode.URL_RESOLVE_FAILED });
  const options = { silent: true, preferredTrack: { ...track, source: "qqmusic" as const } };
  expect(await resolveTrackSource(track, options)).toEqual({
    source: "https://kg.test/original",
    fromCache: false,
    provider: "official",
  });
  expect(await resolveTrackSource(track, options)).toBeNull();
  expect(await resolveDownloadSource(track, "hq", true)).toBeNull();
  expect(mocks.kugou).toHaveBeenCalledTimes(2);
  expect(mocks.qqmusic).not.toHaveBeenCalled();
  expect(mocks.lookup).not.toHaveBeenCalled();
  expect(mocks.cacheLookup).not.toHaveBeenCalled();
});

describe("KG 试听音源", () => {
  const track: Track = { id: "kg", title: "KG", source: "kugou", artists: [], duration: 260_000 };
  const preview = {
    available: true,
    url: "http://fs.youthandroid2.kugou.com/preview.mp3",
    isTrial: true,
  };

  it("只有开启试听时才使用试听直链，且不缓存", async () => {
    mocks.settings.system.cache.songCache.enabled = true;
    mocks.kugou.mockResolvedValueOnce(preview).mockResolvedValueOnce(preview);
    const onError = vi.fn();
    expect(await resolveTrackSource(track, { silent: true, onError })).toBeNull();
    expect(onError).toHaveBeenCalledWith(ErrorCode.NETEASE_TRIAL_DISABLED);
    mocks.settings.player.allowTrialPlay = true;
    expect(await resolveTrackSource(track)).toEqual({
      source: preview.url,
      fromCache: false,
      provider: "trial",
    });
  });

  it("下载跳过只有试听的歌曲", async () => {
    mocks.kugou.mockResolvedValueOnce(preview);
    expect(await resolveDownloadSource(track, "hq", true)).toBeNull();
  });
});

describe("优先播放下载文件", () => {
  it("远端流媒体只返回身份占位符，凭据和播放会话由主进程解析", async () => {
    const result = await resolveTrackSource({
      id: "server:remote",
      source: "streaming",
      serverId: "server",
      originalId: "remote",
      title: "歌曲",
      artists: [],
      duration: 1000,
    });
    expect(result?.source).toBe("streaming://server/remote");
  });
  it("命中下载后跳过缓存和在线地址解析", async () => {
    mocks.settings.system.cache.songCache.enabled = true;
    mocks.lookup.mockResolvedValueOnce("C:/downloads/song.flac");
    const track: Track = { id: "1", title: "test", source: "netease", artists: [], duration: 1000 };
    expect(await resolveTrackSource(track)).toEqual({
      source: "C:/downloads/song.flac",
      fromCache: false,
      provider: "download",
    });
    expect(mocks.lookup).toHaveBeenCalledExactlyOnceWith({ source: "netease", id: "1" });
    expect(mocks.cacheLookup).not.toHaveBeenCalled();
    expect(mocks.netease).not.toHaveBeenCalled();
  });

  it("流媒体下载按服务器身份查询，并跳过远端地址解析", async () => {
    mocks.lookup.mockResolvedValueOnce("C:/downloads/stream.flac");
    await resolveTrackSource({
      id: "song",
      source: "streaming",
      serverId: "server",
      originalId: "remote",
      title: "stream",
      artists: [],
      duration: 1000,
    });
    expect(mocks.lookup).toHaveBeenCalledExactlyOnceWith({
      source: "streaming",
      id: "song",
      serverId: "server",
      originalId: "remote",
    });
  });

  it("下载查询异常时继续在线解析", async () => {
    mocks.lookup.mockRejectedValueOnce(new Error("database error"));
    mocks.netease.mockResolvedValueOnce({
      available: true,
      url: "https://music/song",
      isTrial: false,
    });
    const result = await resolveTrackSource({
      id: "1",
      source: "netease",
      title: "test",
      artists: [],
      duration: 1000,
    });
    expect(result?.source).toBe("https://music/song");
    expect(mocks.netease).toHaveBeenCalledOnce();
  });
});

describe("音源解析失败原因", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });
  it.each(["netease", "qqmusic", "kugou"] as const)(
    "%s API 异常不会被无插件覆盖",
    async (source) => {
      mocks[source].mockRejectedValueOnce(new Error("fetch failed"));
      const onError = vi.fn();
      const track: Track = { id: "1", title: "test", source, artists: [], duration: 1000 };
      expect(await resolveTrackSource(track, { silent: true, onError })).toBeNull();
      expect(onError).toHaveBeenCalledExactlyOnceWith(ErrorCode.NETWORK_ERROR);
      expect(mocks.error).not.toHaveBeenCalled();
    },
  );
  it("歌曲无版权仍保留单曲错误", async () => {
    mocks.netease.mockResolvedValueOnce({
      available: false,
      errorCode: ErrorCode.NETEASE_UNAVAILABLE,
    });
    await resolveTrackSource({
      id: "1",
      title: "test",
      source: "netease",
      artists: [],
      duration: 1000,
    });
    expect(mocks.error).toHaveBeenCalledExactlyOnceWith(ErrorCode.NETEASE_UNAVAILABLE);
  });
});
