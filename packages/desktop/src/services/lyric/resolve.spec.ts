import { registerTestPlatforms } from "../../../tests/platforms";
import { createPinia, setActivePinia } from "pinia";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { Track } from "@splayer/sdk";
import { useSettingsStore } from "@/stores/settings";

const mockRequestPlatformLyric = vi.fn();
const mockRequestStreamingLyric = vi.fn();
const mockRequestTTMLOverlay = vi.fn();
const mockRequestTTMLSearch = vi.fn();
const mockForgetMatch = vi.fn();
const mockConvertBatch = vi.fn();

vi.mock("./request", () => ({
  requestPlatformLyric: (...args: unknown[]) => mockRequestPlatformLyric(...args),
  requestStreamingLyric: (...args: unknown[]) => mockRequestStreamingLyric(...args),
  requestTTMLOverlay: (...args: unknown[]) => mockRequestTTMLOverlay(...args),
  requestTTMLSearch: (...args: unknown[]) => mockRequestTTMLSearch(...args),
}));

const mockGetManualMatch = vi.fn();
const mockMatchById = vi.fn();
const mockMatchLocalLyric = vi.fn();
const mockFetchTTMLById = vi.fn();
const mockSearchCandidates = vi.fn();
const mockRememberMatch = vi.fn();

const mockWindowApi = {
  lyrics: {
    fetchTTMLById: (...args: unknown[]) => mockFetchTTMLById(...args),
    forgetMatch: (...args: unknown[]) => mockForgetMatch(...args),
    getManualMatch: (...args: unknown[]) => mockGetManualMatch(...args),
    matchById: (...args: unknown[]) => mockMatchById(...args),
    matchLocalLyric: (...args: unknown[]) => mockMatchLocalLyric(...args),
    rememberMatch: (...args: unknown[]) => mockRememberMatch(...args),
    searchCandidates: (...args: unknown[]) => mockSearchCandidates(...args),
  },
  opencc: { convertBatch: (...args: unknown[]) => mockConvertBatch(...args) },
  desktopLyric: { onConfigChange: vi.fn(() => () => {}) },
  taskbarLyric: { onConfigChange: vi.fn(() => () => {}) },
  dynamicIsland: { onConfigChange: vi.fn(() => () => {}) },
  window: {
    onDesktopLyricVisibilityChange: vi.fn(() => () => {}),
    onDynamicIslandVisibilityChange: vi.fn(() => () => {}),
    onTaskbarLyricVisibilityChange: vi.fn(() => () => {}),
    isDesktopLyricOpen: vi.fn().mockResolvedValue(false),
    isDynamicIslandOpen: vi.fn().mockResolvedValue(false),
    isTaskbarLyricOpen: vi.fn().mockResolvedValue(false),
  },
};

// @ts-expect-error test mock
window.api = mockWindowApi;
beforeAll(() => registerTestPlatforms());

import {
  resolveOnlineByPreference,
  resolveStreamingByPreference,
  resolveTTMLOverlay,
  resolveUserLyric,
} from "./resolve";

const createTrack = (id: string): Track => ({
  id,
  source: "alpha",
  title: `Song ${id}`,
  artists: [{ id: "a1", name: "Artist" }],
  duration: 180_000,
});

const createLocalTrack = (source: Track["source"] = "local"): Track => ({
  ...createTrack("track"),
  source,
  serverId: "server",
  originalId: "original",
});

/** 生成只有行级时间的 TTML 歌词 */
const plainTTML = (): string => {
  const lines = Array.from({ length: 12 }, (_, index) => {
    const begin = (1 + index * 4).toFixed(2);
    const end = (4 + index * 4).toFixed(2);
    const text = `line${index} alpha${index} bravo${index} charlie${index}`;
    return `<p begin="${begin}s" end="${end}s">${text}</p>`;
  });
  return `<tt xmlns="http://www.w3.org/ns/ttml"><body><div>${lines.join("")}</div></body></tt>`;
};

describe("resolveUserLyric 手动选择优先", () => {
  beforeEach(() => {
    setActivePinia(createPinia());
    vi.clearAllMocks();
    const settings = useSettingsStore();
    settings.system.localLyric.enableLocalLyricOverride = true;
    settings.system.localLyric.repoDirs = ["D:/lyrics"];
    mockMatchLocalLyric.mockResolvedValue({ ok: true, data: "<tt></tt>" });
  });

  it("命中手动选择时优先于本地歌词库，并用候选的歌名和时长取词", async () => {
    mockGetManualMatch.mockResolvedValue({
      platform: "gamma",
      id: "hash",
      name: "候选歌名",
      artist: "Artist",
      duration: 200_000,
    });
    mockMatchById.mockResolvedValue({
      ok: true,
      data: { platform: "gamma", format: "krc", content: "krc" },
    });

    const result = await resolveUserLyric(createTrack("song"));

    expect(result).toMatchObject({
      pinned: true,
      source: { source: "online", platform: "gamma", format: "krc" },
    });
    expect(mockMatchById).toHaveBeenCalledWith(
      "gamma",
      "hash",
      expect.objectContaining({ title: "候选歌名", duration: 200_000 }),
      expect.objectContaining({ prefetch: false }),
    );
    expect(mockMatchLocalLyric).not.toHaveBeenCalled();
  });

  it("手动选择 TTML 时按 AMLL id 取词", async () => {
    mockGetManualMatch.mockResolvedValue({
      platform: "ttml",
      id: "719",
      name: "候选歌名",
      artist: "Artist",
    });
    mockFetchTTMLById.mockResolvedValue({ ok: true, data: "<tt>manual</tt>" });

    const result = await resolveUserLyric(createTrack("song"));

    expect(result).toEqual({
      pinned: true,
      source: { source: "online", format: "ttml" },
      input: { content: "<tt>manual</tt>" },
    });
    expect(mockFetchTTMLById).toHaveBeenCalledWith("719");
    expect(mockMatchById).not.toHaveBeenCalled();
  });

  it("没有手动选择时按当前格式偏好匹配本地歌词库", async () => {
    mockGetManualMatch.mockResolvedValue(null);
    const settings = useSettingsStore();
    settings.lyric.lyricFormatOrder = ["lrc", "ttml"];
    const track = createTrack("song");
    const result = await resolveUserLyric(track);
    expect(mockMatchLocalLyric).toHaveBeenCalledWith(track, ["lrc", "ttml"]);

    expect(result?.source).toEqual({ source: "external", format: "ttml" });
    expect(mockMatchById).not.toHaveBeenCalled();
  });

  it("手动选择的歌词取不到时回退本地歌词库", async () => {
    mockGetManualMatch.mockResolvedValue({
      platform: "alpha",
      id: "1",
      name: "Song",
      artist: "Artist",
    });
    mockMatchById.mockResolvedValue({ ok: false, error: "network" });

    const result = await resolveUserLyric(createTrack("song"));

    expect(result?.source).toEqual({ source: "external", format: "ttml" });
  });
});

describe("resolveOnlineByPreference 平台优先与智能回退", () => {
  beforeEach(() => {
    setActivePinia(createPinia());
    vi.clearAllMocks();
  });

  it("偏好平台命中时：优先返回该偏好平台歌词且不查询其他平台", async () => {
    const settings = useSettingsStore();
    settings.lyric.lyricSourcePreference = "gamma";

    mockRequestPlatformLyric.mockImplementation(async (platform: string) => {
      if (platform === "gamma") {
        return {
          platform: "gamma",
          format: "krc",
          content: "[00:01.000]<0,1000>KGKRC",
        };
      }
      return null;
    });

    const result = await resolveOnlineByPreference(createTrack("song_hit"));

    expect(result).not.toBeNull();
    expect(result?.source.platform).toBe("gamma");
    expect(result?.source.format).toBe("krc");
    expect(mockRequestPlatformLyric).toHaveBeenCalledTimes(1);
    expect(mockRequestPlatformLyric).toHaveBeenCalledWith("gamma", expect.anything(), "test.gamma");
  });

  it("偏好平台查无此歌时：自动智能回退至其余音源平台成功获取歌词", async () => {
    const settings = useSettingsStore();
    settings.lyric.lyricSourcePreference = "gamma";
    settings.lyric.lyricSourceOrder = ["alpha", "beta", "gamma"];

    // KG完全查无此歌，QM有
    mockRequestPlatformLyric.mockImplementation(async (platform: string) => {
      if (platform === "gamma") return null;
      if (platform === "alpha") return null;
      if (platform === "beta") {
        return {
          platform: "beta",
          format: "qrc",
          content: "[1000,1000]QMQRC(1000,1000)",
        };
      }
      return null;
    });

    const result = await resolveOnlineByPreference(createTrack("song_fallback"));

    expect(result).not.toBeNull();
    expect(result?.source.platform).toBe("beta");
    expect(result?.source.format).toBe("qrc");
    // 验证确实先查了KG，KG没有才查了 alpha 和 beta
    expect(mockRequestPlatformLyric).toHaveBeenCalledWith("gamma", expect.anything(), "test.gamma");
    expect(mockRequestPlatformLyric).toHaveBeenCalledWith("alpha", expect.anything(), "test.alpha");
    expect(mockRequestPlatformLyric).toHaveBeenCalledWith("beta", expect.anything(), "test.beta");
  });
});

/** 生成基准用的逐行歌词 */
const plainLyric = (prefix = "line", offsetMs = 0): string =>
  Array.from({ length: 12 }, (_, index) => {
    const start = 1000 + index * 4000 + offsetMs;
    const seconds = (start / 1000).toFixed(2).padStart(5, "0");
    return `[00:${seconds}]${prefix}${index} ${prefix}alpha${index} ${prefix}bravo${index} ${prefix}charlie${index}`;
  }).join("\n");

/** 生成带真实逐字时间的 QRC 歌词 */
const timedLyric = (prefix = "line", offsetMs = 0): string =>
  Array.from({ length: 12 }, (_, index) => {
    const start = 1000 + index * 4000 + offsetMs;
    const words = [
      `${prefix}${index} `,
      `${prefix}alpha${index} `,
      `${prefix}bravo${index} `,
      `${prefix}charlie${index}`,
    ];
    const timed = words.map((word, position) => `${word}(${start + position * 500},500)`);
    return `[${start},2000]${timed.join("")}`;
  }).join("\n");

/** 让 mock 按平台返回指定歌词 */
const mockPlatforms = (
  lyrics: Partial<Record<string, { format: string; content: string } | Promise<unknown>>>,
): void => {
  mockRequestPlatformLyric.mockImplementation(async (platform: string) => {
    const entry = await lyrics[platform];
    return entry ? { platform, ...(entry as object) } : null;
  });
};

describe("resolveOnlineByPreference 候选验证", () => {
  beforeEach(() => {
    setActivePinia(createPinia());
    vi.clearAllMocks();
    mockForgetMatch.mockReset();
    mockSearchCandidates.mockReset();
    mockSearchCandidates.mockResolvedValue({ ok: true, data: [] });
    mockMatchById.mockReset();
    mockConvertBatch.mockReset();
    mockConvertBatch.mockImplementation(async (texts: string[]) => texts);
    const settings = useSettingsStore();
    settings.lyric.lyricSourcePreference = "auto";
    settings.lyric.smartPreferOnline = true;
    settings.lyric.lyricSourceOrder = ["alpha", "beta", "gamma"];
  });

  it("自身平台歌词先上屏，同版本的更优候选只再替换一次", async () => {
    mockPlatforms({
      alpha: { format: "lrc", content: plainLyric() },
      beta: { format: "qrc", content: timedLyric() },
      gamma: { format: "lrc", content: plainLyric() },
    });
    const committed: string[] = [];

    const result = await resolveOnlineByPreference(createTrack("song"), {
      onCandidate: (lyric) => committed.push(lyric.source.format),
    });

    expect(committed).toEqual(["lrc", "qrc"]);
    expect(result?.source.platform).toBe("beta");
  });

  it("更优候选还在简繁复核时，其他候选不抢先替换", async () => {
    let releaseKugou: (lyric: { format: string; content: string }) => void = () => {};
    const gammaLyric = new Promise((resolve) => (releaseKugou = resolve));
    // QRC 与 KRC 的逐字结构可以互相改写，文本保持一致
    const krcContent = timedLyric().replace(
      /([^\s()\]]+ ?)\((\d+),500\)/g,
      (_, word: string, start: string) => `<${(Number(start) - 1000) % 4000},500,0>${word}`,
    );
    mockConvertBatch.mockImplementation(async (texts: string[]) => {
      releaseKugou({ format: "krc", content: krcContent });
      await new Promise((resolve) => setTimeout(resolve, 10));
      return texts.map((text) => text.replaceAll("other", "line"));
    });
    mockPlatforms({
      alpha: { format: "lrc", content: plainLyric() },
      beta: { format: "qrc", content: timedLyric("other") },
      gamma: gammaLyric,
    });
    const committed: string[] = [];

    const result = await resolveOnlineByPreference(createTrack("song"), {
      onCandidate: (lyric) => committed.push(lyric.source.format),
    });

    expect(committed).toEqual(["lrc", "qrc"]);
    expect(result?.source.platform).toBe("beta");
  });

  it("内容不同的候选即使格式更优也被拒绝，并清除错误匹配", async () => {
    mockPlatforms({
      alpha: { format: "lrc", content: plainLyric() },
      beta: { format: "qrc", content: timedLyric("other") },
    });

    const result = await resolveOnlineByPreference(createTrack("song"));

    expect(result?.source.platform).toBe("alpha");
    expect(mockForgetMatch).toHaveBeenCalledWith(expect.anything(), "beta", "test.beta");
  });

  it("最佳候选被拒绝时改用同平台通过验证的其他版本，并记住它", async () => {
    mockPlatforms({
      alpha: { format: "lrc", content: plainLyric() },
      beta: { format: "qrc", content: timedLyric("other") },
    });
    mockSearchCandidates.mockResolvedValue({
      ok: true,
      data: [
        {
          platform: "beta",
          id: "best",
          name: "Song song",
          artist: "Artist",
          tags: ["name", "artist"],
          best: true,
          autoMatched: false,
        },
        {
          platform: "beta",
          id: "alt",
          pluginId: "test.beta",
          extra: { version: "other" },
          name: "Song song (Version)",
          artist: "Artist",
          tags: ["name", "artist"],
          best: false,
          autoMatched: false,
        },
      ],
    });
    mockMatchById.mockResolvedValue({
      ok: true,
      data: { platform: "beta", format: "qrc", content: timedLyric() },
    });
    const track = createTrack("song");

    const result = await resolveOnlineByPreference(track);

    expect(result?.source.platform).toBe("beta");
    expect(result?.source.format).toBe("qrc");
    expect(mockMatchById).toHaveBeenCalledTimes(1);
    expect(mockMatchById).toHaveBeenCalledWith("beta", "alt", expect.anything(), {
      prefetch: false,
      pluginId: "test.beta",
      extra: { version: "other" },
    });
    expect(mockRememberMatch).toHaveBeenCalledWith(
      track,
      expect.objectContaining({
        platform: "beta",
        pluginId: "test.beta",
        id: "alt",
        extra: { version: "other" },
      }),
    );
  });

  it("基准不足以判断时保留基准", async () => {
    mockPlatforms({
      alpha: { format: "lrc", content: "[00:01.00]纯音乐，请欣赏" },
      beta: { format: "qrc", content: timedLyric() },
    });

    const result = await resolveOnlineByPreference(createTrack("song"));

    expect(result?.source.platform).toBe("alpha");
    expect(mockForgetMatch).not.toHaveBeenCalled();
  });

  it("候选没有真实逐字时间时不算升级", async () => {
    mockPlatforms({
      alpha: { format: "lrc", content: plainLyric() },
      beta: { format: "ttml", content: plainTTML() },
    });

    const result = await resolveOnlineByPreference(createTrack("song"));

    expect(result?.source.platform).toBe("alpha");
  });

  it("时间整体偏移的候选带上校正量", async () => {
    mockPlatforms({
      alpha: { format: "lrc", content: plainLyric() },
      beta: { format: "qrc", content: timedLyric("line", 3000) },
    });

    const result = await resolveOnlineByPreference(createTrack("song"));

    expect(result?.source.platform).toBe("beta");
    expect(result?.source.timeShiftMs).toBe(-3000);
  });

  it("偏移过大的候选被拒绝", async () => {
    mockPlatforms({
      alpha: { format: "lrc", content: plainLyric() },
      beta: { format: "qrc", content: timedLyric("line", 20_000) },
    });

    const result = await resolveOnlineByPreference(createTrack("song"));

    expect(result?.source.platform).toBe("alpha");
  });

  it("简繁不同的同版本候选在转换后通过", async () => {
    const baseline = plainLyric("愛");
    mockPlatforms({
      alpha: { format: "lrc", content: baseline.replaceAll("愛", "爱") },
      beta: { format: "qrc", content: timedLyric("愛") },
    });
    mockConvertBatch.mockImplementation(async (texts: string[]) =>
      texts.map((text) => text.replaceAll("愛", "爱")),
    );

    const result = await resolveOnlineByPreference(createTrack("song"));

    expect(result?.source.platform).toBe("beta");
    expect(mockConvertBatch).toHaveBeenCalledWith(expect.anything(), "t2s");
  });

  it("没有基准时按格式接受候选，保持现有行为", async () => {
    mockPlatforms({ beta: { format: "qrc", content: timedLyric("other") } });

    const result = await resolveOnlineByPreference(createTrack("song"));

    expect(result?.source.platform).toBe("beta");
  });

  it("等待自身平台返回前不提交其他平台候选", async () => {
    let resolveOwn!: (value: unknown) => void;
    mockPlatforms({
      alpha: new Promise((resolve) => {
        resolveOwn = resolve;
      }),
      beta: { format: "qrc", content: timedLyric() },
    });
    const committed: string[] = [];

    const pending = resolveOnlineByPreference(createTrack("song"), {
      onCandidate: (lyric) => committed.push(lyric.source.format),
    });
    await new Promise((resolve) => setTimeout(resolve));
    expect(committed).toEqual([]);

    resolveOwn({ format: "lrc", content: plainLyric() });
    await pending;
    expect(committed).toEqual(["lrc", "qrc"]);
  });

  it("其余平台不可能更优时立即提交，不等慢平台", async () => {
    mockPlatforms({
      alpha: { format: "lrc", content: plainLyric() },
      beta: { format: "qrc", content: timedLyric() },
      gamma: new Promise(() => {}),
    });
    const committed: string[] = [];

    void resolveOnlineByPreference(createTrack("song"), {
      onCandidate: (lyric) => committed.push(lyric.source.format),
    });

    await vi.waitFor(() => expect(committed).toEqual(["lrc", "qrc"]));
  });

  it("顺序模式命中不可超越的结果后不再请求后续平台", async () => {
    mockPlatforms({
      alpha: { format: "lrc", content: plainLyric() },
      beta: { format: "qrc", content: timedLyric() },
      gamma: { format: "krc", content: "" },
    });

    const result = await resolveOnlineByPreference(createTrack("song"), { sequential: true });

    expect(result?.source.platform).toBe("beta");
    expect(mockRequestPlatformLyric).toHaveBeenCalledTimes(2);
  });

  it("本地歌词作为基准，内容不同的在线歌词不覆盖", async () => {
    mockPlatforms({ beta: { format: "qrc", content: timedLyric("other") } });

    const result = await resolveOnlineByPreference(createLocalTrack(), {
      local: {
        source: { source: "external", format: "lrc" },
        input: { content: plainLyric() },
      },
    });

    expect(result).toBeNull();
  });

  it("关闭自动升级时自身平台优先，命中即结束", async () => {
    useSettingsStore().lyric.smartPreferOnline = false;
    mockPlatforms({
      alpha: { format: "yrc", content: "" },
      beta: { format: "lrc", content: plainLyric() },
    });

    const result = await resolveOnlineByPreference({ ...createTrack("song"), source: "beta" });

    expect(result?.source.platform).toBe("beta");
    expect(mockRequestPlatformLyric).toHaveBeenCalledTimes(1);
  });
});

describe("resolveTTMLOverlay 版本校验", () => {
  const lyricTexts = Array.from(
    { length: 12 },
    (_, index) => `line${index} alpha${index} bravo${index} charlie${index}`,
  );
  const baselineLRC = lyricTexts
    .map((text, index) => `[00:${String(index * 4 + 1).padStart(2, "0")}.00]${text}`)
    .join("\n");
  const baseline = { format: "lrc" as const, content: baselineLRC };

  /** 同名异版本：行数与时间相同，但歌词文本完全不同 */
  const otherVersionTTML = (): string => {
    const lines = Array.from({ length: 12 }, (_, index) => {
      const begin = (1 + index * 4).toFixed(2);
      const end = (4 + index * 4).toFixed(2);
      return `<p begin="${begin}s" end="${end}s">夜空の向こう ${index} 歌詞 ${index}</p>`;
    });
    return `<tt xmlns="http://www.w3.org/ns/ttml"><body><div>${lines.join("")}</div></body></tt>`;
  };

  beforeEach(() => {
    setActivePinia(createPinia());
    vi.clearAllMocks();
    useSettingsStore().system.lyric.enableOnlineTTMLLyric = true;
    mockRequestTTMLOverlay.mockResolvedValue({ ok: true, data: null });
    mockRequestTTMLSearch.mockResolvedValue({ ok: true, data: null });
  });

  it("搜索到的 TTML 与基准歌词版本不同时不放行", async () => {
    mockRequestTTMLSearch.mockResolvedValue({ ok: true, data: otherVersionTTML() });

    const result = await resolveTTMLOverlay(createTrack("song"), baseline);

    expect(result).toBeNull();
  });

  it("平台 ID 命中的 TTML 直接采用，不与基准比对也不走搜索", async () => {
    mockRequestTTMLOverlay.mockImplementation(async (_track: Track, platform: string) =>
      platform === "alpha" ? { ok: true, data: otherVersionTTML() } : { ok: true, data: null },
    );

    const result = await resolveTTMLOverlay(createTrack("song"), baseline);

    expect(result?.input.content).toBe(otherVersionTTML());
    expect(mockRequestTTMLSearch).not.toHaveBeenCalled();
  });

  it("与基准同版本的 TTML 正常放行", async () => {
    mockRequestTTMLSearch.mockResolvedValue({ ok: true, data: plainTTML() });

    const result = await resolveTTMLOverlay(createTrack("song"), baseline);

    expect(result?.source).toMatchObject({ source: "online", format: "ttml" });
  });
});

describe("resolveStreamingByPreference", () => {
  beforeEach(() => {
    setActivePinia(createPinia());
    vi.clearAllMocks();
    useSettingsStore().lyric.smartPreferOnline = true;
  });

  it("服务端歌词到达后立即提交，不等在线平台", async () => {
    mockRequestStreamingLyric.mockResolvedValue(plainLyric());
    mockRequestPlatformLyric.mockReturnValue(new Promise(() => {}));
    const committed: string[] = [];

    void resolveStreamingByPreference(createLocalTrack("streaming"), {
      onCandidate: (lyric) => committed.push(lyric.source.source),
    });

    await vi.waitFor(() => expect(committed).toEqual(["external"]));
  });
});
