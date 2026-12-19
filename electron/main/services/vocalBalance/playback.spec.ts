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
vi.mock("@main/utils/logger", () => ({ playerLog: { warn: vi.fn() } }));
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
    getSpeed: () => 1,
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
    const short = Float32Array.of(0.1, -0.1);
    const inference = Promise.withResolvers<Float32Array>();
    mocks.read.mockResolvedValue(short);
    mocks.separate.mockReturnValueOnce(inference.promise);
    playback.setVocalTarget(player.native, 1);
    await flushPromises();
    expect(mocks.separate).toHaveBeenCalledOnce();
    if (action === "seek") {
      player.position.generation++;
      player.position.source = "https://example.test/new";
      playback.updateVocalPlayback(player.native, "playing");
    } else {
      playback.setVocalTarget(player.native, 0);
    }
    expect(mocks.cancel).toHaveBeenCalled();
    expect(mocks.close).toHaveBeenCalledOnce();
    inference.resolve(short);
    await flushPromises();
    const generations = player.pushVocalSegment.mock.calls.map(([generation]) => generation);
    expect(generations).toEqual(action === "seek" ? [2] : []);
    expect(mocks.saveCache).not.toHaveBeenCalled();
    expect(notify).toHaveBeenLastCalledWith(action === "seek" ? "ready" : "idle");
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

  it("靠近窗口末端启用时直接准备相邻短曲尾，不跳过仍可播放的窗口", async () => {
    const player = createPlayer();
    playback.updateVocalPlayback(player.native, "playing", 7);
    player.position.position = 3.4;
    playback.setVocalTarget(player.native, 1);
    await flushPromises();
    expect(mocks.reader).toHaveBeenCalledOnce();
    expect(mocks.separate).toHaveBeenCalledOnce();
    const [, start, vocals] = player.pushVocalSegment.mock.calls[0]!;
    expect(start).toBe(SEGMENT_FRAMES);
    expect(start + vocals.length / 2).toBe(7 * SAMPLE_RATE);
    player.position.position = 4;
    playback.updateVocalPlayback(player.native, "playing");
    expect(notify).toHaveBeenLastCalledWith("ready");
  });

  it("在线定位耗时跨过多个分片时顺序追赶，不重开读头或计算过期内容", async () => {
    const player = createPlayer();
    const first = Promise.withResolvers<Float32Array>();
    mocks.read.mockReturnValueOnce(first.promise);
    player.position.position = (SEGMENT_FRAMES * 1.5) / SAMPLE_RATE;
    playback.setVocalTarget(player.native, 1);
    expect(notify).toHaveBeenLastCalledWith("preparing");
    player.position.position = (SEGMENT_FRAMES * 4 + 16) / SAMPLE_RATE;
    playback.updateVocalPlayback(player.native, "playing");
    expect(notify).toHaveBeenLastCalledWith("slow");
    first.resolve(new Float32Array(mocks.read.mock.calls[0]![0] * 2));
    await flushPromises();
    expect(mocks.reader).toHaveBeenCalledOnce();
    expect(mocks.cancel).not.toHaveBeenCalled();
    expect(mocks.separate).toHaveBeenCalledTimes(3);
    expect(player.pushVocalSegment.mock.calls[0]![1]).toBe(SEGMENT_FRAMES * 4);
    expect(notify).toHaveBeenLastCalledWith("ready");
  });

  it.each(["当前曲", "下一曲"])("%s 推理时取消预读，只保留当前曲", async (owner) => {
    const player = createPlayer();
    const pcm = Float32Array.of(0.2, -0.2);
    mocks.read.mockResolvedValue(pcm);
    if (owner === "下一曲") mocks.separate.mockResolvedValueOnce(pcm);
    const inference = Promise.withResolvers<Float32Array>();
    mocks.separate.mockReturnValueOnce(inference.promise);
    playback.setVocalTarget(player.native, -1);
    player.getVocalBalancePosition.mockClear();
    playback.setVocalTarget(player.native, -0.7);
    playback.setVocalTarget(player.native, 1);
    expect(player.getVocalBalancePosition).not.toHaveBeenCalled();
    expect(mocks.reader).toHaveBeenCalledOnce();
    const abort = new AbortController();
    const publish = vi.fn(() => true);
    const intro = playback.prepareVocalIntro("next.flac", 0, 5000, abort.signal, publish);
    await flushPromises();
    expect(mocks.separate).toHaveBeenCalledTimes(owner === "下一曲" ? 2 : 1);
    abort.abort();
    expect(mocks.close).toHaveBeenCalledTimes(owner === "下一曲" ? 1 : 0);
    inference.resolve(pcm);
    await intro;
    await flushPromises();
    expect(publish).not.toHaveBeenCalled();
    expect(player.pushVocalSegment).toHaveBeenCalledOnce();
    expect(mocks.createSeparator).toHaveBeenCalledOnce();
    expect(notify).toHaveBeenLastCalledWith("ready");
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

  it("慢盘不阻塞暂停时的有限预读，空闲释放模型后可继续推进", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const player = createPlayer("slow-disk.flac");
    mocks.saveCache.mockReturnValue(new Promise(() => {}));
    player.status.state = "paused";
    playback.setVocalTarget(player.native, 0.5);
    await flushPromises();
    expect(mocks.saveCache).toHaveBeenCalledTimes(3);
    playback.updateVocalPlayback(player.native, "paused");
    await flushPromises();
    expect(player.pushVocalSegment).toHaveBeenCalledTimes(3);
    vi.advanceTimersByTime(30_000);
    expect(mocks.close).toHaveBeenCalledOnce();
    player.status.state = "playing";
    player.position.position = SEGMENT_FRAMES / SAMPLE_RATE;
    playback.updateVocalPlayback(player.native, "playing");
    await flushPromises();
    expect(player.pushVocalSegment).toHaveBeenCalledTimes(4);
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
