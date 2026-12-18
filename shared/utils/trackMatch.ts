/**
 * 清理歌曲元数据中的空白与常见分隔符
 * @param text - 原始曲名、歌手或专辑名
 * @returns 用于候选比较的文本
 */
export const normalizeMetadata = (text: string | undefined | null): string => {
  if (!text) return "";
  return text.toLowerCase().replace(/[、&;，,/|()·・\s\-_'"`~!?？！.。]+/g, "");
};

/**
 * 判断任一非空文本是否包含另一个非空文本
 * @param left - 已清理的原曲文本
 * @param right - 已清理的候选文本
 */
export const bothContains = (left: string, right: string): boolean =>
  left.length > 0 && right.length > 0 && (left.includes(right) || right.includes(left));

/**
 * 比较曲目时长，缺少有效时长时不视为命中
 * @param leftMs - 原曲时长（毫秒）
 * @param rightMs - 候选时长（毫秒）
 * @param toleranceMs - 允许的最大偏差（毫秒）
 */
export const durationClose = (leftMs?: number, rightMs?: number, toleranceMs = 5000): boolean =>
  !!leftMs && !!rightMs && Math.abs(leftMs - rightMs) <= toleranceMs;

/**
 * 判断已知时长差是否超过歌词与标签匹配的阈值
 * @param leftMs - 原曲时长（毫秒）
 * @param rightMs - 候选时长（毫秒）
 */
export const durationFar = (leftMs?: number, rightMs?: number): boolean =>
  !!leftMs && !!rightMs && Math.abs(leftMs - rightMs) > 20000;

/**
 * 按歌词与标签候选的共同权重计分，筛选条件由调用方决定
 * @param match - 各项元数据的匹配结果
 * @returns 候选分数
 */
export const scoreCandidate = (match: {
  /** 曲名完全相同 */
  titleExact: boolean;
  /** 曲名为子串匹配 */
  titlePartial: boolean;
  /** 歌手完全命中 */
  artistExact: boolean;
  /** 歌手部分命中 */
  artistPartial: boolean;
  /** 专辑名称相同 */
  album: boolean;
  /** 时长接近 */
  duration: boolean;
}): number => {
  const title = match.titleExact ? 10 : match.titlePartial ? 4 : 0;
  const artist = match.artistExact ? 5 : match.artistPartial ? 2 : 0;
  return title + artist + (match.album ? 2 : 0) + (match.duration ? 3 : 0);
};
