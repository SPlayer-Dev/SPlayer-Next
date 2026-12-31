import { it, expect, vi } from "vitest";
import { defineComponent, nextTick } from "vue";
import { mount } from "@vue/test-utils";
import type { NowPlayingApi, NowPlayingSnapshot } from "@shared/types/nowPlaying";
import i18n from "@/i18n";
import { usePlayback } from "./usePlayback";

it("切歌推送优先于旧快照，暂停定位只给歌词叠加偏移", async () => {
  const off = vi.fn();
  const command = vi.fn();
  let publish!: (data: NowPlayingSnapshot) => void;
  let position!: Parameters<NowPlayingApi["onPositionSync"]>[0];
  const base = {
    track: { id: "a", source: "local", duration: 90000 },
    speed: 1,
    playing: false,
    position: 0,
    lyricOffsetMs: 120,
  } as NowPlayingSnapshot;
  vi.stubGlobal("api", {
    mini: { connect: vi.fn(), onControls: () => off, command },
    nowPlaying: {
      onLyricChange: (cb) => {
        publish = cb;
        return off;
      },
      onPositionSync: (cb) => {
        position = cb;
        return off;
      },
      onLyricOffsetChange: () => off,
      requestSnapshot: async () => base,
    } satisfies Partial<NowPlayingApi>,
  });
  const wrapper = mount(defineComponent({ setup: usePlayback, render: () => null }), {
    global: { plugins: [i18n] },
  });
  try {
    publish({ ...base, track: { ...base.track!, id: "b" } });
    await nextTick();
    position({ ...base, position: 6000 });
    expect(wrapper.vm.track?.id).toBe("b");
    expect(wrapper.vm.position).toBe(6000);
    expect(wrapper.vm.lyricTime()).toBe(6120);
    wrapper.vm.seek(4100);
    expect(command).toHaveBeenCalledWith({ type: "seek", key: wrapper.vm.key, value: 4100 });
  } finally {
    wrapper.unmount();
    vi.unstubAllGlobals();
  }
  expect(off).toHaveBeenCalledTimes(4);
});
