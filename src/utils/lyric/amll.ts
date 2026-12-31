import type { LyricLine } from "lyric-kit";
import type { LyricDisplayOptions } from "@shared/types/lyrics";

/**
 * 按显示偏好复制 AMLL 歌词，有逐词音译时不再重复显示整行音译
 * @param lines - 原始歌词快照
 * @param options - 主界面同步的辅助歌词开关
 * @returns 各窗口独立使用的行与词
 */
export const prepareAmllLines = (
  lines: readonly LyricLine[],
  options: LyricDisplayOptions,
): LyricLine[] =>
  lines.map((line) => {
    const wordRoman =
      options.showWordRomanization && line.words.some((word) => word.romanWord?.trim());
    return {
      ...line,
      translatedLyric: options.showTranslation ? line.translatedLyric : "",
      romanLyric: options.showRomanization && !wordRoman ? line.romanLyric : "",
      words: line.words.map((word) => {
        const copy = { ...word };
        if (!options.showWordRomanization) delete copy.romanWord;
        if (!options.showRuby) delete copy.ruby;
        return copy;
      }),
    };
  });
