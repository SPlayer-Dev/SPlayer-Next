import { registerTestPlatforms } from "../../tests/platforms";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Track } from "@splayer/sdk";
import { ErrorCode } from "@shared/types/errors";

const mocks = vi.hoisted(() => ({
  alpha: vi.fn(),
  beta: vi.fn(),
  gamma: vi.fn(),
  profile: vi.fn(),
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
vi.mock("@/stores/account", () => ({ useAccountStore: () => ({ getProfile: mocks.profile }) }));
vi.mock("@/utils/errors", () => ({ handleError: mocks.error }));
import { resolvePlatformPlayback, resolveTrackSource } from "./audioSource";
import { resolveDownloadSource } from "./download/source";

beforeEach(async () => {
  vi.clearAllMocks();
  mocks.profile.mockReturnValue(null);
  mocks.lookup.mockReset().mockResolvedValue(null);
  mocks.cacheLookup.mockReset().mockResolvedValue(null);
  mocks.settings.player.songLevel = "hq";
  mocks.settings.player.allowTrialPlay = false;
  mocks.settings.player.multiSource = false;
  mocks.settings.system.cache.songCache.enabled = false;
  Object.assign(window, {
    api: {
      apis: {
        invoke: async ({ id, input }: { id: "alpha" | "beta" | "gamma"; input: unknown }) => ({
          ok: true,
          data: await mocks[id](input),
        }),
      },
      download: { lookup: mocks.lookup },
      cache: { song: { lookup: mocks.cacheLookup, fetch: mocks.cacheFetch } },
    },
  });
  await registerTestPlatforms();
});

it("换源后按实际歌曲和音质读取缓存，保留匹配结果", async () => {
  mocks.settings.player.multiSource = true;
  mocks.settings.system.cache.songCache.enabled = true;
  mocks.cacheLookup.mockResolvedValue("cached.mp3");
  const track: Track = { id: "1", title: "A", source: "alpha", artists: [], duration: 1000 };
  const preferredTrack = { ...track, source: "beta" as const, id: "2" };
  const result = await resolveTrackSource(track, { preferredTrack });
  expect(mocks.cacheLookup).toHaveBeenCalledWith('o:["test.beta","beta",null,false,"2",null,"hq"]');
  expect(result).toMatchObject({
    source: "cached.mp3",
    fromCache: true,
    matchedTrack: preferredTrack,
  });
  expect(mocks.beta).not.toHaveBeenCalled();
});

it("降级返回的完整音频只缓存到实际档位", async () => {
  mocks.settings.player.songLevel = "hi-res";
  mocks.settings.system.cache.songCache.enabled = true;
  const url = "https://qm.test/audio.ogg";
  mocks.beta.mockResolvedValueOnce({ isTrial: false, url, level: "sq" });
  const result = await resolveTrackSource({
    id: "song",
    mediaId: "media",
    source: "beta",
    title: "test",
    artists: [],
    duration: 1000,
  });
  await result?.cacheRequest?.();
  expect(mocks.cacheLookup).toHaveBeenCalledWith(
    'o:["test.beta","beta",null,false,"song","media","hi-res"]',
  );
  expect(mocks.cacheFetch).toHaveBeenCalledWith(
    'o:["test.beta","beta",null,false,"song","media","sq"]',
    "beta",
    url,
    undefined,
  );
});

it("私人云盘仅播放当前账号返回的原文件，失效后不复用缓存或换源", async () => {
  mocks.profile.mockReturnValue({ userId: "owner" });
  const track: Track = {
    id: "cloud:" + "a".repeat(64),
    source: "gamma",
    cloud: true,
    ownerId: "owner",
    title: "private",
    artists: [],
    duration: 1000,
  };
  mocks.settings.player.multiSource = true;
  mocks.settings.system.cache.songCache.enabled = true;
  mocks.lookup.mockResolvedValue("local.mp3");
  mocks.cacheLookup.mockResolvedValue("cached.mp3");
  mocks.gamma
    .mockResolvedValueOnce({ url: "https://kg.test/original", isTrial: false })
    .mockResolvedValueOnce({ reason: "unavailable" });
  const options = { silent: true, preferredTrack: { ...track, source: "beta" as const } };
  expect(await resolveTrackSource(track, options)).toEqual({
    source: "https://kg.test/original",
    fromCache: false,
    provider: "platform",
    providerKey: "test.gamma/gamma",
  });
  expect(await resolveTrackSource(track, options)).toBeNull();
  mocks.gamma.mockRejectedValueOnce(new Error("请求失败"));
  expect(await resolveTrackSource(track, options)).toBeNull();
  expect(await resolvePlatformPlayback(track, "hq", "preload")).toEqual({ reason: "expired" });
  mocks.profile.mockReturnValue({ userId: "other" });
  expect(await resolveTrackSource(track, options)).toBeNull();
  expect(await resolveDownloadSource(track, "hq", true)).toBeNull();
  expect(mocks.gamma).toHaveBeenCalledTimes(3);
  expect(mocks.beta).not.toHaveBeenCalled();
  expect(mocks.lookup).not.toHaveBeenCalled();
  expect(mocks.cacheLookup).not.toHaveBeenCalled();
});

it("补充地址优先于试听和跨平台匹配，解码失败只跳过对应提供方", async () => {
  const track: Track = {
    id: "song",
    source: "alpha",
    title: "A",
    artists: [{ name: "歌手" }],
    duration: 1000,
  };
  await registerTestPlatforms({
    alpha: [
      {
        instance: 1001,
        pluginId: "other",
        name: "补充",
        capabilities: { playback: ["resolve"] },
      },
    ],
  });
  mocks.settings.player.multiSource = true;
  mocks.settings.player.allowTrialPlay = true;
  const preview = { url: "https://example.test/clip", isTrial: true };
  mocks.alpha
    .mockResolvedValueOnce(preview)
    .mockResolvedValueOnce({ url: "https://example.test/full", isTrial: false });
  const invoke = vi.spyOn(window.api.apis, "invoke");
  const resolved = await resolveTrackSource(track);
  expect(resolved).toMatchObject({
    source: "https://example.test/full",
    providerKey: "other/alpha",
  });
  expect(invoke.mock.calls[1][0]).toMatchObject({
    id: "alpha",
    provider: 1001,
    action: { module: "playback", method: "resolve" },
  });
  expect(mocks.beta).not.toHaveBeenCalled();
  mocks.settings.player.multiSource = false;
  mocks.alpha.mockResolvedValueOnce(preview);
  const next = await resolveTrackSource(track, { skippedProviders: new Set(["other/alpha"]) });
  expect(next?.provider).toBe("trial");
  expect(mocks.alpha).toHaveBeenCalledTimes(3);
});

describe("试听音源", () => {
  const track: Track = {
    id: "kg",
    title: "preview",
    source: "gamma",
    artists: [],
    duration: 260_000,
  };
  const preview = {
    url: "https://preview.test/preview.mp3",
    isTrial: true,
  };

  it("只有开启试听时才使用试听直链，且不缓存", async () => {
    mocks.settings.system.cache.songCache.enabled = true;
    mocks.gamma.mockResolvedValueOnce(preview).mockResolvedValueOnce(preview);
    const onError = vi.fn();
    expect(await resolveTrackSource(track, { silent: true, onError })).toBeNull();
    expect(onError).toHaveBeenCalledWith(ErrorCode.PLATFORM_TRIAL_DISABLED);
    mocks.settings.player.allowTrialPlay = true;
    expect(await resolveTrackSource(track)).toEqual({
      source: preview.url,
      fromCache: false,
      provider: "trial",
      providerKey: "test.gamma/gamma",
    });
  });

  it("下载跳过只有试听的歌曲", async () => {
    mocks.gamma.mockResolvedValueOnce(preview);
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
    const track: Track = { id: "1", title: "test", source: "alpha", artists: [], duration: 1000 };
    expect(await resolveTrackSource(track)).toEqual({
      source: "C:/downloads/song.flac",
      fromCache: false,
      provider: "download",
    });
    expect(mocks.lookup).toHaveBeenCalledExactlyOnceWith({ source: "alpha", id: "1" });
    expect(mocks.cacheLookup).not.toHaveBeenCalled();
    expect(mocks.alpha).not.toHaveBeenCalled();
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
    mocks.alpha.mockResolvedValueOnce({
      url: "https://music/song",
      isTrial: false,
    });
    const result = await resolveTrackSource({
      id: "1",
      source: "alpha",
      title: "test",
      artists: [],
      duration: 1000,
    });
    expect(result?.source).toBe("https://music/song");
    expect(mocks.alpha).toHaveBeenCalledOnce();
  });
});

describe("音源解析失败原因", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });
  it.each(["alpha", "beta", "gamma"] as const)("%s API 异常不会被无插件覆盖", async (source) => {
    mocks[source].mockRejectedValueOnce(new Error("fetch failed"));
    const onError = vi.fn();
    const track: Track = { id: "1", title: "test", source, artists: [], duration: 1000 };
    expect(await resolveTrackSource(track, { silent: true, onError })).toBeNull();
    expect(onError).toHaveBeenCalledExactlyOnceWith(ErrorCode.NETWORK_ERROR);
    expect(mocks.error).not.toHaveBeenCalled();
  });
  it("歌曲无版权仍保留单曲错误", async () => {
    mocks.alpha.mockResolvedValueOnce({
      reason: "unavailable",
    });
    await resolveTrackSource({
      id: "1",
      title: "test",
      source: "alpha",
      artists: [],
      duration: 1000,
    });
    expect(mocks.error).toHaveBeenCalledExactlyOnceWith(ErrorCode.PLATFORM_UNAVAILABLE);
  });
});
