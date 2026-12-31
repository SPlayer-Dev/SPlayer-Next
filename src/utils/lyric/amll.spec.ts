import { describe, expect, it } from "vitest";
import type { LyricLine } from "lyric-kit";
import { prepareAmllLines } from "./amll";

const options = {
  showTranslation: true,
  showRomanization: true,
  showWordRomanization: true,
  showRuby: true,
};
const span = { startTime: 1200, endTime: 1600, word: "あ" };
const line: LyricLine = {
  ...span,
  translatedLyric: "译文",
  romanLyric: "a",
  isBG: false,
  isDuet: false,
  words: [{ ...span, romanWord: "a", ruby: [span] }],
};

describe("AMLL 歌词显示偏好", () => {
  it("逐词音译优先，缺少有效逐词音译时保留整行音译", () => {
    const [word, fallback] = prepareAmllLines(
      [line, { ...line, words: [{ ...span, romanWord: " " }] }],
      options,
    );
    expect(word.romanLyric).toBe("");
    expect(word.words[0].romanWord).toBe("a");
    expect(fallback.romanLyric).toBe("a");
  });
  it("各窗口分别选择翻译、词内注音和音译，不修改原始时间或内容", () => {
    const [filtered] = prepareAmllLines([line], {
      ...options,
      showTranslation: false,
      showWordRomanization: false,
      showRuby: false,
    });
    expect(filtered.translatedLyric).toBe("");
    expect(filtered.romanLyric).toBe("a");
    expect(filtered.words).toEqual([span]);
    expect(prepareAmllLines([line], options)[0].words[0]).toEqual({
      ...span,
      romanWord: "a",
      ruby: [span],
    });
    expect(line.translatedLyric).toBe("译文");
  });
});
