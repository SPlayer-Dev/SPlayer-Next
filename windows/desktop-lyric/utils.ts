import type { LyricLine } from "lyric-kit";

import type { DesktopLyricAlign } from "@shared/types/settings";

/** 超长文本的滚动方式 */
export type LyricScrollMode = "lyric" | "marquee";

/** 沿文字排版方向的对齐方式 */
export type LyricTextAlign = "start" | "center" | "end";

/** 待渲染行的数据载体 */
export interface DisplayItem {
  key: string;
  index: number;
  line: LyricLine;
  align: LyricTextAlign;
  scrollMode?: LyricScrollMode;
  isPlaceholder?: boolean;
  isNext?: boolean;
  /** 决定滚动进度的歌词行，翻译行指向对应的原文行 */
  timingLine?: LyricLine;
}

/**
 * 构造占位歌词行
 * @param text 占位文本
 */
export const makePlaceholderLine = (text: string): LyricLine => ({
  words: [{ word: text, startTime: 0, endTime: 0 }],
  translatedLyric: "",
  romanLyric: "",
  startTime: 0,
  endTime: 0,
  isBG: false,
  isDuet: false,
});

/**
 * 计算横排行偏移，或将竖排双列分布在中心线两侧
 * @param index - 显示行索引
 * @param fontSize - 主字号
 * @param centeredPair - 是否为竖排双列
 * @returns 行在排列轴上的偏移
 */
export const getLineOffset = (index: number, fontSize: number, centeredPair: boolean): string => {
  const gap = Math.round(fontSize * 1.6);
  return `${(centeredPair ? index - 0.5 : index) * gap}px`;
};

/** 字号下限（与设置 schema 一致） */
const MIN_FONT_SIZE = 20;
/** 字号上限（与设置 schema 一致） */
const MAX_FONT_SIZE = 96;
/** 对应最小字号的窗口高度 */
const MIN_WINDOW_HEIGHT = 140;
/** 对应最大字号的窗口高度 */
const MAX_WINDOW_HEIGHT = 360;

/**
 * 字号线性映射到窗口总高度
 * 与 CSS 解耦：不依赖 line-height / padding 等可变因素，留足视觉余量
 * @param fontSize 主字号 px
 */
export const computeWindowHeight = (fontSize: number): number => {
  const clamped = Math.min(Math.max(Math.round(fontSize), MIN_FONT_SIZE), MAX_FONT_SIZE);
  const ratio = (clamped - MIN_FONT_SIZE) / (MAX_FONT_SIZE - MIN_FONT_SIZE);
  return Math.round(MIN_WINDOW_HEIGHT + ratio * (MAX_WINDOW_HEIGHT - MIN_WINDOW_HEIGHT));
};

/**
 * 沿文字排版方向对齐，两端对齐时按歌词行交替
 * @param index - 歌词行索引，歌曲信息和占位文本传 null
 * @param baseAlign - 已保存的对齐设置
 * @returns 该行的文字对齐方式
 */
export const resolveAlign = (
  index: number | null,
  baseAlign: DesktopLyricAlign,
): LyricTextAlign => {
  if (baseAlign === "justify") {
    if (index === null) return "center";
    return index % 2 === 0 ? "start" : "end";
  }
  if (baseAlign === "center") return "center";
  return baseAlign === "left" ? "start" : "end";
};
