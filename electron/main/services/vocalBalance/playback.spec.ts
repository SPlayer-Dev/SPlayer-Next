import { flushPromises } from "@vue/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AudioPlayer, VocalAnalysisReader } from "@splayer/audio-engine";
import type { PlayerState } from "@shared/types/player";
import { readStart, SAMPLE_RATE, SEGMENT_FRAMES } from "./windows";

const mocks = vi.hoisted(() => ({
  reader: vi.fn<typeof VocalAnalysisReader>(),
  read: vi.fn<(frames: number) => Promise<Float32Array>>(),
  cancel: vi.fn(),
  createSeparator: vi.fn(),
  separate: vi.fn<(pcm: Float32Array) => Promise<Float32Array>>(),
  close: vi.fn(),
  readCache: vi.fn(),
  saveCache: vi.fn(),
}));
vi.mock("@main/services/engine", () => ({
  getEngine: () => ({ VocalAnalysisReader: mocks.reader }),
}));
vi.mock("@main/utils/paths", () => ({
  vocalModelDir: "model",
}));
vi.mock("./model", () => ({ createVocalSeparator: mocks.createSeparator }));
vi.mock("./cache", () => ({ readVocalCache: mocks.readCache, saveVocalCache: mocks.saveCache }));

let playback: typeof import("./playback");
const notify = vi.fn();

/**
 * 模拟原生播放器的源时钟和投递结果，可独立改变进度、暂停状态与音源代次
 * @param source - 实际播放地址或本地路径
 * @returns 原生接口和可检查的会话与调度记录
 */
const createPlayer = (source = "https://example.test/audio") => {
  const position = { generation: 1, position: 0, source };
  const status = { state: "playing" as PlayerState };
  const getVocalBalancePosition = vi.fn(() => position);
  const pushVocalSegment = vi.fn<AudioPlayer["pushVocalSegment"]>().mockReturnValue(true);
  const api = {
    getStatus: () => status,
    getPosition: () => position.position,
    getVocalBalancePosition,
    pushVocalSegment,
    setVocalBalance: vi.fn(),
  };
  return { native: api as unknown as AudioPlayer, position, status, ...api };
};

beforeEach(async () => {
  vi.resetAllMocks();
  vi.resetModules();
  playback = await import("./playback");
  playback.onVocalStatus(notify);
  mocks.reader.mockImplementation(
    class {
      read = mocks.read;
      cancel = mocks.cancel;
    },
  );
  mocks.read.mockImplementation(async (frames) => new Float32Array(frames * 2));
  mocks.createSeparator.mockReturnValue({ separate: mocks.separate, close: mocks.close });
  mocks.separate.mockImplementation(async (pcm) => pcm);
  mocks.readCache.mockResolvedValue({ file: "test-segment", revision: 0 });
});

afterEach(() => {
  playback.resetVocalPlayback();
  vi.useRealTimers();
});

describe("人声分离播放调度", () => {
  it.each(["seek", "disable"])("%s 在推理中取消，迟到的旧声音不投递也不写缓存", async (action) => {
    const player = createPlayer("first.flac");
    const short = new Float32Array([0.1, -0.1, 0.2, -0.2]);
    mocks.read.mockResolvedValue(short);
    let finish!: (pcm: Float32Array) => void;
    mocks.separate.mockImplementationOnce(() => new Promise((resolve) => (finish = resolve)));
    playback.setVocalTarget(player.native, 1);
    await flushPromises();
    expect(mocks.separate).toHaveBeenCalledOnce();
    if (action === "seek") {
      player.position.generation++;
      player.position.position = SEGMENT_FRAMES / SAMPLE_RATE;
      player.position.source = "https://example.test/new";
      const seekResult = new Float32Array((SEGMENT_FRAMES + 4) * 2);
      mocks.read.mockResolvedValueOnce(seekResult);
      playback.updateVocalPlayback(player.native, "playing");
    } else {
      playback.setVocalTarget(player.native, 0);
    }
    expect(mocks.cancel).toHaveBeenCalled();
    expect(mocks.close).toHaveBeenCalledOnce();
    finish(short);
    await flushPromises();
    expect(player.pushVocalSegment.mock.calls.every(([generation]) => generation === 2)).toBe(true);
    expect(mocks.saveCache).not.toHaveBeenCalled();
    if (action === "seek") {
      expect(player.pushVocalSegment).toHaveBeenCalled();
      expect(notify).toHaveBeenLastCalledWith("ready");
    } else {
      expect(player.pushVocalSegment).not.toHaveBeenCalled();
      expect(notify).toHaveBeenLastCalledWith("idle");
    }
  });

  it("命中本地分轨后直接发布有限曲尾，向引擎提供与声部对齐的原声", async () => {
    const player = createPlayer("cached-song.flac");
    const pcm = new Float32Array([0.6, -0.5, 0.8, -0.7]);
    const vocals = new Float32Array([0.1, -0.2, 0.3, -0.4]);
    mocks.read.mockResolvedValue(pcm);
    mocks.readCache.mockResolvedValue({ file: "hit", revision: 0, samples: vocals });
    playback.setVocalTarget(player.native, -1);
    await flushPromises();
    expect(player.pushVocalSegment).toHaveBeenCalledExactlyOnceWith(1, 0, vocals, pcm);
    expect(mocks.read).toHaveBeenCalledOnce();
    expect(mocks.cancel).toHaveBeenCalledOnce();
    expect(mocks.createSeparator).not.toHaveBeenCalled();
    expect(mocks.saveCache).not.toHaveBeenCalled();
    expect(notify).toHaveBeenLastCalledWith("ready");
  });

  it("在线音源的伴奏端使用推理读头的原曲参考，保留双声道的内容和帧数", async () => {
    const player = createPlayer();
    player.position.position = SEGMENT_FRAMES / SAMPLE_RATE;
    const input = new Float32Array([0.6, -0.5, -0.8, 0.7]);
    const vocals = new Float32Array([0.3, -0.1, -0.6, 0.2]);
    const context = (SEGMENT_FRAMES - readStart(SEGMENT_FRAMES)) * 2;
    const window = new Float32Array(context + input.length);
    const prediction = new Float32Array(window.length);
    window.set(input, context);
    prediction.set(vocals, context);
    mocks.read.mockResolvedValue(window);
    mocks.separate.mockResolvedValue(prediction);
    playback.setVocalTarget(player.native, -1);
    await flushPromises();
    expect(mocks.readCache).not.toHaveBeenCalled();
    expect(player.pushVocalSegment).toHaveBeenCalledExactlyOnceWith(
      1,
      SEGMENT_FRAMES,
      vocals,
      input,
    );
  });

  it("连续播放中后继分片落后时回退，追上后恢复可调，在线源不落盘", async () => {
    const player = createPlayer();
    let finish!: () => void;
    mocks.separate
      .mockImplementationOnce(async (pcm) => pcm)
      .mockImplementationOnce(async (pcm) => pcm)
      .mockImplementationOnce((pcm) => new Promise((resolve) => (finish = () => resolve(pcm))));
    player.pushVocalSegment.mockImplementation(
      (_generation, start, vocals) =>
        start + vocals.length / 2 > player.position.position * SAMPLE_RATE,
    );
    playback.setVocalTarget(player.native, 0.8);
    await flushPromises();
    expect(notify.mock.calls.flat()).toEqual(["preparing", "ready"]);
    player.position.position = (SEGMENT_FRAMES * 3 + 100) / SAMPLE_RATE;
    playback.updateVocalPlayback(player.native, "playing");
    expect(notify).toHaveBeenLastCalledWith("slow");
    finish();
    await flushPromises();
    player.position.position = (SEGMENT_FRAMES * 4 + 100) / SAMPLE_RATE;
    playback.updateVocalPlayback(player.native, "playing");
    expect(notify).toHaveBeenLastCalledWith("ready");
    expect(mocks.readCache).not.toHaveBeenCalled();
    expect(mocks.saveCache).not.toHaveBeenCalled();
  });

  it("首个有效分片算完即生效，连续拖动只更新混音参数", async () => {
    const player = createPlayer();
    let finish!: () => void;
    mocks.separate.mockImplementation(
      (pcm) => new Promise((resolve) => (finish = () => resolve(pcm))),
    );
    playback.setVocalTarget(player.native, -0.5);
    await flushPromises();
    player.getVocalBalancePosition.mockClear();
    playback.setVocalTarget(player.native, -0.7);
    playback.setVocalTarget(player.native, -1);
    expect(player.getVocalBalancePosition).not.toHaveBeenCalled();
    expect(mocks.reader).toHaveBeenCalledOnce();
    finish();
    await flushPromises();
    expect(player.pushVocalSegment).toHaveBeenCalledOnce();
    expect(notify).toHaveBeenLastCalledWith("ready");
  });

  it("首个预测已播完时直接跳到下一网格，第一份有效结果立即提交", async () => {
    const player = createPlayer();
    const seconds = SEGMENT_FRAMES / SAMPLE_RATE;
    let finish!: () => void;
    mocks.separate.mockImplementation(
      (pcm) => new Promise((resolve) => (finish = () => resolve(pcm))),
    );
    player.pushVocalSegment.mockImplementation(
      (_generation, start, vocals) =>
        start + vocals.length / 2 > player.position.position * SAMPLE_RATE,
    );
    player.position.position = 0.9 * seconds;
    playback.setVocalTarget(player.native, 1);
    await flushPromises();
    player.position.position = 1.6 * seconds;
    finish();
    await flushPromises();
    expect(mocks.reader.mock.calls.at(-1)?.[1]).toBe(readStart(2 * SEGMENT_FRAMES));
    expect(mocks.createSeparator).toHaveBeenCalledOnce();
    player.position.position = 2.2 * seconds;
    finish();
    await flushPromises();
    expect(player.pushVocalSegment.mock.calls.map(([, start]) => start)).toEqual([
      0,
      2 * SEGMENT_FRAMES,
    ]);
    expect(notify).toHaveBeenLastCalledWith("ready");
  });

  it("写入本地缓存尚未结束时继续准备下一窗口", async () => {
    const player = createPlayer("slow-disk.flac");
    mocks.saveCache.mockReturnValue(new Promise(() => {}));
    playback.setVocalTarget(player.native, -1);
    await flushPromises();
    expect(player.pushVocalSegment).toHaveBeenCalledTimes(3);
    expect(mocks.separate).toHaveBeenCalledTimes(3);
  });

  it("算力持续落后时跳过过期窗口并保留热模型，暂停可立即准备当前位置", async () => {
    const player = createPlayer();
    let finish!: () => void;
    mocks.separate.mockImplementation(
      (pcm) => new Promise((resolve) => (finish = () => resolve(pcm))),
    );
    player.pushVocalSegment.mockImplementation(
      (_generation, start, vocals) =>
        start + vocals.length / 2 > player.position.position * SAMPLE_RATE,
    );
    playback.setVocalTarget(player.native, 1);
    await flushPromises();
    for (let i = 1; i <= 2; i++) {
      player.position.position = (SEGMENT_FRAMES * 1.5 * i + 16) / SAMPLE_RATE;
      finish();
      await flushPromises();
    }
    expect(mocks.reader.mock.calls.at(-1)?.[1]).toBe(readStart(SEGMENT_FRAMES * 4));
    expect(mocks.createSeparator).toHaveBeenCalledOnce();
    expect(notify).toHaveBeenLastCalledWith("slow");
    player.status.state = "paused";
    playback.updateVocalPlayback(player.native, "paused");
    finish();
    await flushPromises();
    expect(mocks.reader.mock.calls.at(-1)?.[1]).toBe(readStart(SEGMENT_FRAMES * 3));
    finish();
    await flushPromises();
    expect(notify).toHaveBeenLastCalledWith("ready");
  });

  it("在网格中段首次启用时显示准备中，播放越过首段仍未就绪才报告落后", async () => {
    const player = createPlayer();
    player.position.position = (SEGMENT_FRAMES * 1.5) / SAMPLE_RATE;
    let finish!: (pcm: Float32Array) => void;
    mocks.read.mockImplementationOnce(() => new Promise((resolve) => (finish = resolve)));
    playback.setVocalTarget(player.native, -1);
    expect(notify).toHaveBeenLastCalledWith("preparing");
    player.position.position = (SEGMENT_FRAMES * 2 + 1) / SAMPLE_RATE;
    playback.updateVocalPlayback(player.native, "playing");
    expect(notify).toHaveBeenLastCalledWith("slow");
    playback.setVocalTarget(player.native, 0);
    finish(new Float32Array());
    await flushPromises();
    expect(notify).toHaveBeenLastCalledWith("idle");
  });

  it("分离失败后再次提交相同偏向，重新准备当前源而不等待切歌", async () => {
    const player = createPlayer("test.flac");
    mocks.read.mockResolvedValue(new Float32Array([1, -1]));
    mocks.separate.mockRejectedValueOnce(new Error("模型中断"));
    playback.setVocalTarget(player.native, -1);
    await flushPromises();
    expect(notify).toHaveBeenLastCalledWith("error");
    playback.updateVocalPlayback(player.native, "playing");
    expect(mocks.createSeparator).toHaveBeenCalledOnce();
    playback.setVocalTarget(player.native, -1);
    await flushPromises();
    expect(mocks.createSeparator).toHaveBeenCalledTimes(2);
    expect(player.pushVocalSegment).toHaveBeenCalledOnce();
    expect(mocks.saveCache).toHaveBeenCalledOnce();
    expect(notify).toHaveBeenLastCalledWith("ready");
  });

  it("同步预读失败不打断播放，同一代次等待重试；原生拒绝的新偏向不生效", async () => {
    const player = createPlayer();
    player.status.state = "paused";
    mocks.reader.mockImplementationOnce(function () {
      throw new Error("预读不可用");
    });
    expect(() => playback.setVocalTarget(player.native, -0.4)).not.toThrow();
    expect(playback.getVocalTarget()).toBe(-0.4);
    expect(notify).toHaveBeenLastCalledWith("error");
    playback.updateVocalPlayback(player.native, "paused");
    expect(mocks.reader).toHaveBeenCalledOnce();
    player.setVocalBalance.mockImplementationOnce(() => {
      throw new Error("播放器已释放");
    });
    expect(() => playback.setVocalTarget(player.native, 1)).toThrow("播放器已释放");
    expect(playback.getVocalTarget()).toBe(-0.4);
    playback.setVocalTarget(player.native, -0.4);
    await flushPromises();
    expect(mocks.reader).toHaveBeenCalledTimes(2);
    expect(notify).toHaveBeenLastCalledWith("ready");
  });

  it("暂停时前瞻有界，空闲释放模型并在恢复推进时继续补足", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const player = createPlayer();
    player.status.state = "paused";
    playback.setVocalTarget(player.native, 0.5);
    await flushPromises();
    const count = player.pushVocalSegment.mock.calls.length;
    expect(count).toBeLessThanOrEqual(3);
    for (let i = 0; i < 12; i++) playback.updateVocalPlayback(player.native, "paused");
    await flushPromises();
    expect(player.pushVocalSegment).toHaveBeenCalledTimes(count);
    vi.advanceTimersByTime(30_000);
    if (count > 0) expect(mocks.close).toHaveBeenCalledOnce();
    player.status.state = "playing";
    player.position.position = SEGMENT_FRAMES / SAMPLE_RATE;
    playback.updateVocalPlayback(player.native, "playing");
    await flushPromises();
    expect(player.pushVocalSegment.mock.calls.length).toBeGreaterThan(count);
  });

  it("居中时不查询音源，已到末端的读头不启动模型", async () => {
    const player = createPlayer();
    playback.setVocalTarget(player.native, 0);
    playback.updateVocalPlayback(player.native, "playing");
    expect(player.getVocalBalancePosition).not.toHaveBeenCalled();
    expect(mocks.reader).not.toHaveBeenCalled();
    mocks.read.mockResolvedValue(new Float32Array());
    playback.setVocalTarget(player.native, 1);
    await flushPromises();
    playback.updateVocalPlayback(player.native, "playing");
    expect(mocks.read).toHaveBeenCalledOnce();
    expect(mocks.createSeparator).not.toHaveBeenCalled();
    expect(player.pushVocalSegment).not.toHaveBeenCalled();
  });
});
