import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { enableAutoUnmount, flushPromises, mount } from "@vue/test-utils";
import { createI18n } from "vue-i18n";
import { parseLyric } from "lyric-kit";
import LyricMatchDialog from "./LyricMatchDialog.vue";

const mocks = vi.hoisted(() => ({
  track: { id: "one", title: "测试", artists: [], source: "local", path: "/one.flac", cuePath: "" },
  request: vi.fn(),
  save: vi.fn(),
  apply: vi.fn(),
  error: vi.fn(),
}));
vi.mock("@/stores/media", () => ({
  useMediaStore: () => ({ track: mocks.track, parsedLyric: [] }),
}));
vi.mock("@/stores/settings", () => ({
  useSettingsStore: () => ({ system: { lyric: {}, download: { lyricFileFormat: "lrc" } } }),
}));
vi.mock("@/stores/status", () => ({ useStatusStore: () => ({}) }));
vi.mock("@/composables/useToast", () => ({ toast: { success: vi.fn(), error: mocks.error } }));
vi.mock("@/composables/usePlaybackTime", () => ({
  usePlaybackTime: () => ({ start: vi.fn(), stop: vi.fn() }),
}));
vi.mock("@/services/lyric/loader", () => ({ loadForTrack: vi.fn() }));
vi.mock("@/services/lyric/preload", () => ({ invalidatePreloadedLyric: vi.fn() }));
vi.mock("@/services/lyric/resolve", () => ({ requestManualLyric: mocks.request }));
vi.mock("@/core/player", () => ({ saveTrackTags: mocks.save }));

const match = { platform: "netease", id: "2", name: "候选", artist: "测试", tags: [] };
const lyric = {
  source: { source: "online", format: "lrc" },
  input: { content: "[00:01]主行", translation: "[00:01]译文", romaji: "[00:01]读音" },
};

enableAutoUnmount(afterEach);
beforeEach(() => {
  Object.assign(mocks.track, { source: "local", path: "/one.flac", cuePath: "" });
  mocks.request.mockResolvedValue(lyric);
  mocks.save.mockResolvedValue([{ path: "/one.flac", success: true }]);
  vi.stubGlobal("api", {
    lyrics: {
      getManualMatch: async () => null,
      searchCandidates: async () => ({ ok: true, data: [match] }),
      setManualMatch: mocks.apply,
    },
  });
});
afterEach(() => vi.unstubAllGlobals());

/** 打开匹配弹窗并预览候选，使用真实的歌词解析及序列化 */
const preview = async () => {
  const wrapper = mount(LyricMatchDialog, {
    props: { open: false },
    global: {
      plugins: [
        createI18n({ legacy: false, locale: "zh-CN", missingWarn: false, fallbackWarn: false }),
      ],
      stubs: {
        SDialog: { template: '<div><slot/><slot name="footer"/></div>' },
        SPopover: { template: '<div><slot name="trigger"/><slot/></div>' },
        SButton: {
          props: ["disabled", "loading"],
          template: '<button :disabled="disabled || loading"><slot/></button>',
        },
        SCard: { template: "<article><slot/></article>" },
        SInput: true,
        STabs: true,
        STag: true,
        SLoading: true,
        SCheckbox: true,
        SSelect: true,
      },
    },
  });
  await wrapper.setProps({ open: true });
  await flushPromises();
  await wrapper.get("article").trigger("click");
  await flushPromises();
  const button = (key: string) =>
    wrapper.findAll("button").find((b) => b.text() === "player.lyricMatch." + key);
  return { wrapper, button };
};

describe("将预览歌词写入本地文件", () => {
  it("确认后只发送路径和歌词，不改手动匹配或其他标签", async () => {
    const { button, wrapper } = await preview();
    expect(mocks.save).not.toHaveBeenCalled();
    expect(button("confirmWrite")).toBeDefined();
    await button("confirmWrite")!.trigger("click");
    await flushPromises();
    const [edits] = mocks.save.mock.calls[0];
    expect(edits).toEqual([{ path: "/one.flac", lyrics: expect.any(String) }]);
    expect(parseLyric(edits[0].lyrics).lines[0]).toMatchObject({
      startTime: 1000,
      translatedLyric: "译文",
      romanLyric: "读音",
    });
    expect(edits[0].lyrics).toContain("主行");
    expect(mocks.apply).not.toHaveBeenCalled();
    expect(wrapper.emitted("update:open")).toEqual([[false]]);
  });

  it("使用此歌词仍只保存手动选择", async () => {
    const { button } = await preview();
    await button("apply")!.trigger("click");
    expect(mocks.apply).toHaveBeenCalledWith(mocks.track, match);
    expect(mocks.save).not.toHaveBeenCalled();
  });

  it.each([{ source: "streaming" }, { path: "" }, { cuePath: "/disc.cue" }])(
    "禁止写入 %o",
    async (fields) => {
      Object.assign(mocks.track, fields);
      expect((await preview()).button("writeTag")).toBeUndefined();
    },
  );

  it("新候选无歌词时不能写入旧预览", async () => {
    const { button, wrapper } = await preview();
    expect(button("writeTag")).toBeDefined();
    mocks.request.mockResolvedValueOnce(null);
    await wrapper.get("article").trigger("click");
    await flushPromises();
    expect(button("writeTag")).toBeUndefined();
  });

  it("写入失败保留预览供重试", async () => {
    mocks.save.mockResolvedValueOnce([{ path: "/one.flac", success: false }]);
    const { wrapper, button } = await preview();
    expect(button("confirmWrite")).toBeDefined();
    await button("confirmWrite")!.trigger("click");
    await flushPromises();
    expect(mocks.error).toHaveBeenCalled();
    expect(wrapper.emitted("update:open")).toBeUndefined();
    expect(button("confirmWrite")!.element.disabled).toBe(false);
  });
});
