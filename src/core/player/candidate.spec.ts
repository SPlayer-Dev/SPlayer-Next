import { describe, expect, it } from "vitest";
import type { Track } from "@shared/types/player";
import { getNextTrackCandidate, type CandidateContext } from "./candidate";

const tracks: Track[] = ["a", "b", "c"].map((id) => ({
  id,
  title: id,
  source: "netease",
  artists: [],
  duration: 1000,
}));
const context: CandidateContext = {
  queue: tracks,
  playIndex: 2,
  fmMode: false,
  heartMode: true,
  heartModeWantMore: true,
  playedOnce: [true, true, false],
  shuffleMode: "off",
  skipKeywordsSongs: false,
  skipTrackKeywords: [],
};

describe("心动模式预载候选", () => {
  it.each([false, true])("队尾本曲已播放=%s 时保留更多推荐续推入口", (played) => {
    expect(getNextTrackCandidate({ ...context, playedOnce: [true, true, played] })).toBeNull();
  });

  it.each([
    { heartMode: false },
    { heartModeWantMore: false },
    { playedOnce: [false, true, false] },
  ])("尚未满足续推条件时允许普通回绕：%j", (overrides) => {
    expect(getNextTrackCandidate({ ...context, ...overrides })?.index).toBe(0);
  });

  it("非队尾仍可预载下一首", () => {
    expect(getNextTrackCandidate({ ...context, playIndex: 1 })?.index).toBe(2);
  });

  it("后台续推追加后预载新曲，不再将原队尾视作回绕", () => {
    expect(
      getNextTrackCandidate({
        ...context,
        queue: [...tracks, { ...tracks[0], id: "new" }],
        playedOnce: [true, true, true, false],
      })?.track.id,
    ).toBe("new");
  });

  it("关键词跳过队尾曲时也不能回绕绕过续推", () => {
    expect(
      getNextTrackCandidate({
        ...context,
        playIndex: 1,
        playedOnce: [true, false, true],
        skipKeywordsSongs: true,
        skipTrackKeywords: ["c"],
      }),
    ).toBeNull();
  });

  it("随机模式队尾继续禁止预载回绕", () => {
    expect(getNextTrackCandidate({ ...context, heartMode: false, shuffleMode: "on" })).toBeNull();
  });
});
