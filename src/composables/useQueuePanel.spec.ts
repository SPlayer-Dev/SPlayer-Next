import { beforeEach, describe, expect, it, vi } from "vitest";
import { shallowRef } from "vue";
const mocks = vi.hoisted(() => ({
  status: {
    heartMode: true,
    heartModeSeedId: "seed" as string | null,
    repeatMode: "list",
    shuffleMode: "off",
    playIndex: 0,
  },
  reset: vi.fn(),
  stop: vi.fn(),
  sync: vi.fn(),
  clear: vi.fn(),
  remove: vi.fn().mockResolvedValue(null),
}));
vi.mock("localforage", () => ({
  default: {
    createInstance: () => ({ setItem: vi.fn().mockResolvedValue(null), removeItem: mocks.remove }),
  },
}));
vi.mock("@/stores/status", () => ({ useStatusStore: () => mocks.status }));
vi.mock("@/stores/media", () => ({ useMediaStore: () => ({ clear: mocks.clear }) }));
vi.mock("@/stores/theme", () => ({ useThemeStore: () => ({ coverColor: null }) }));
vi.mock("@/core/player", () => ({ stop: mocks.stop, syncPlayMode: mocks.sync }));
vi.mock("@/core/player/heartMode", () => ({ resetSession: mocks.reset }));
vi.mock("vue-i18n", () => ({ useI18n: () => ({ t: (key: string) => key }) }));
import * as queue from "@/stores/queue";
import { useQueuePanel } from "./useQueuePanel";
describe("清空心动队列", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.status.heartMode = true;
    mocks.status.heartModeSeedId = "seed";
    mocks.status.playIndex = 0;
  });
  it("清空时同步释放模式、种子、删除记录与原队列快照", () => {
    queue.setQueue([{ id: "1", source: "netease", title: "心动", artists: [], duration: 1000 }]);
    queue.savePreviousQueue(0);
    useQueuePanel({ listRef: shallowRef(null) }).clearAll();
    expect(queue.queue.value).toEqual([]);
    expect(queue.previousQueue.value).toBeNull();
    expect(mocks.status.heartMode).toBe(false);
    expect(mocks.status.heartModeSeedId).toBeNull();
    expect(mocks.status.playIndex).toBe(-1);
    expect(mocks.reset).toHaveBeenCalledOnce();
    expect(mocks.sync).toHaveBeenCalledOnce();
    expect(mocks.remove).toHaveBeenCalledWith("previousPlayList");
    expect(mocks.stop).toHaveBeenCalledOnce();
  });
});
