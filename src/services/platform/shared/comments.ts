import type { Track } from "@shared/types/player";
/** 跨平台评论匹配使用歌名和全部歌手 */
export const toKeyword = (track: Track): string =>
  `${track.title} ${track.artists.map((artist) => artist.name).join(" ")}`.trim();

/** 保留数字和字符串形式的评论标识 */
export const toStringId = (value: unknown): string => {
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "bigint") return String(value);
  return "";
};

/** 过滤空白评论字段 */
export const optionalString = (value: unknown): string | undefined => {
  if (typeof value !== "string") return undefined;
  const text = value.trim();
  return text || undefined;
};
