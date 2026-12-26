import type { QMSong } from "@shared/types/platform/qqmusic";
import { isExplicitLabel, stripExplicitLabel } from "@shared/utils/explicit";
import { qqAlbumCover } from "@shared/utils/platform/qqmusic";
import { formatSingerName } from "./config";

/** 搜索、专辑与歌手接口共用的上游歌曲结构 */
export interface QMAudioInfo {
  id?: number;
  mid?: string;
  title?: string;
  name?: string;
  /** 标题中超出原名部分的展示后缀（如 Explicit 版本标记） */
  title_extra?: string;
  interval?: number;
  singer?: Array<{ id?: number; mid?: string; name?: string }>;
  album?: { mid?: string; name?: string; title?: string; pmid?: string; time_public?: string };
  /** 碟片索引，从 0 开始 */
  index_cd?: number;
  /** 专辑内音轨号，从 1 开始 */
  index_album?: number;
  /** 发行日期（如 YYYY-MM-DD） */
  time_public?: string;
  file?: {
    media_mid?: string;
    size_96aac?: number;
    size_128mp3?: number;
    size_320mp3?: number;
    size_ape?: number;
    size_flac?: number;
    size_192ogg?: number;
    size_hires?: number;
    hires_sample?: number;
    hires_bitdepth?: number;
  };
  pay?: {
    pay_month?: number;
    pay_play?: number;
    price_album?: number;
    price_track?: number;
    time_free?: number;
  };
}

/**
 * 从发行日期字符串提取年份
 * @param raw - 发行日期字符串（如 "2023-06-19"）
 * @returns 有效年份，无法解析时返回 undefined
 */
const parseYear = (raw: string | undefined): number | undefined => {
  const match = raw?.trim().match(/^(\d{4})/);
  if (!match) return undefined;
  const year = Number(match[1]);
  return year >= 1800 && year <= 9999 ? year : undefined;
};

/**
 * 统一 QM 曲库歌曲，播放付费状态与下载、整张专辑的定价分开判断
 * @param song - 上游歌曲数据
 * @param albumMid - 专辑接口已知的专辑 MID
 * @returns 时长以毫秒表示的歌曲信息
 */
export const normalizeQMSong = (song: QMAudioInfo, albumMid = ""): QMSong => {
  const mid = song.album?.mid || albumMid;
  const pictureMid = mid || song.album?.pmid;
  const rawTitle = song.title || song.name || "";
  const { pay } = song;
  const paid = pay?.pay_play === 1 && pay.time_free !== 1;
  const purchase =
    paid && pay.pay_month === 0 && ((pay.price_album ?? 0) > 0 || (pay.price_track ?? 0) > 0);
  const explicit = isExplicitLabel(song.title_extra) || isExplicitLabel(rawTitle);
  return {
    id: String(song.id ?? ""),
    mid: song.mid ?? "",
    name: explicit ? stripExplicitLabel(rawTitle) : rawTitle,
    explicit: explicit || undefined,
    artist: formatSingerName(song.singer),
    artists: song.singer?.map(({ mid, name }) => ({ mid, name })) ?? [],
    album: song.album?.name || song.album?.title || "",
    albumMid: mid,
    disc: song.index_cd !== undefined ? song.index_cd + 1 : undefined,
    track: song.index_album && song.index_album > 0 ? song.index_album : undefined,
    year: parseYear(song.time_public ?? song.album?.time_public),
    duration: (song.interval ?? 0) * 1000,
    mediaMid: song.file?.media_mid ?? "",
    pay: {
      payalbum: purchase ? 1 : 0,
      payplay: paid ? 1 : 0,
    },
    size96: song.file?.size_96aac ?? 0,
    size128: song.file?.size_128mp3 ?? 0,
    size320: song.file?.size_320mp3 ?? 0,
    sizeApe: song.file?.size_ape ?? 0,
    sizeFlac: song.file?.size_flac ?? 0,
    sizeOgg: song.file?.size_192ogg ?? 0,
    // size_new[0] 指向母带文件，不能据此推断原生 Hi-Res 规格
    sizeHiRes: song.file?.size_hires ?? 0,
    hiResSampleRate: song.file?.hires_sample ?? 0,
    hiResBitDepth: song.file?.hires_bitdepth ?? 0,
    cover: pictureMid ? qqAlbumCover(pictureMid) : "",
    coverOriginal: pictureMid ? qqAlbumCover(pictureMid, 800) : "",
  };
};
