import type { AudioQuality, Track, TrackFee } from "@shared/types/player";
import type { KGSong } from "@shared/types/platform/kugou";
import { trackQuality } from "./quality";

/**
 * 区分 KG 私有云盘文件与使用曲库哈希的普通歌曲
 * @param track - 待检查的歌曲
 * @returns 是否属于 KG 私有云盘
 */
export const isKGCloudTrack = (
  track: Pick<Track, "source" | "id" | "cloud"> | null | undefined,
): boolean => track?.source === "kugou" && track.cloud === true && track.id.startsWith("cloud:");

/** HTML 实体反转义 */
const ENTITY_MAP: Record<string, string> = {
  "&nbsp;": " ",
  "&amp;": "&",
  "&lt;": "<",
  "&gt;": ">",
  "&quot;": '"',
  "&apos;": "'",
  "&#039;": "'",
};

/**
 * 实体反转义与清洗
 * @param str - 原始字符串
 * @returns 清洗后的字符串
 */
export const decodeName = (str: string | null | undefined): string => {
  if (!str) return "";
  return str.replace(/&nbsp;|&amp;|&lt;|&gt;|&quot;|&apos;|&#039;/g, (s) => ENTITY_MAP[s] ?? s);
};

/**
 * 安全升级 http 链接为 https
 * @param url - 原始 URL
 * @returns 安全 URL
 */
export const secureUrl = (url: string | undefined): string =>
  url?.replace(/^http:\/\//, "https://") ?? "";

/**
 * 填充并安全化KG图片模板（如替换 {size} 占位符）
 * @param url - 封面 URL
 * @param size - 尺寸
 * @returns 最终封面 URL
 */
export const fillCover = (url: string | undefined, size = 300): string | undefined => {
  if (!url) return undefined;
  const replaced = url.replace(/\{size\}/g, String(size));
  return secureUrl(replaced);
};

/**
 * 生成 KG 缩略图和播放器高清封面，仅改写已知图床中的尺寸段
 * @param url - 带占位符或固定尺寸的封面地址
 * @returns 300px 缩略图和 1080px 高清封面
 */
export const getCoverUrls = (url: string | undefined) => {
  const template = url?.replace(
    /^(https?:\/\/(?:[\w-]+\.)*(?:kugou|kgimg)\.com\/(?:stdmusic|mcommon|kugouicon|custom)\/)\d{1,4}(?=\/\d{8}\/)/i,
    "$1{size}",
  );
  return { cover: fillCover(template, 300), coverOriginal: fillCover(template, 1080) };
};

/**
 * 将 KG 付费标识转换为应用层等级
 * 0: 免费
 * 1: VIP
 * 4: 数字专辑 (EP)
 * @param song - KG 歌曲
 * @returns 付费等级
 */
const kgTrackFee = (song: KGSong): TrackFee => {
  const payType = song.pay?.payplay ?? 0;
  const privilege = song.pay?.privilege ?? 0;
  const feeType = song.pay?.feetype ?? 0;
  const pkgPrice = song.pay?.pkg_price ?? 0;
  const price = song.pay?.price ?? 0;

  // 必须单独购买且不可通过 VIP 包月畅听 (pkg_price === 0 && price > 0)，或独立数字专辑 (pay_type === 2 或 feetype === 1)
  if (feeType === 1 || payType === 2 || (pkgPrice === 0 && price > 0)) {
    return 4;
  }

  // VIP 会员专享
  if (payType === 1 || payType === 3 || privilege >= 8) {
    return 1;
  }

  return 0;
};

/**
 * 按 KG 文件档位展示音质，未提供的采样率和位深留待播放时读取
 * @param song - KG 歌曲
 * @param durationMs - 歌曲毫秒时长
 * @returns 音质和对应文件大小
 */
const kgTrackQuality = (
  song: KGSong,
  durationMs: number,
): { quality: AudioQuality; fileSize: number } | undefined => {
  const create = trackQuality(durationMs);
  const sizes = song.sizes;
  if (sizes?.flac24bit) return create("flac", sizes.flac24bit, 0, 24, 0);
  if (sizes?.flac) return create("flac", sizes.flac, 0, 0, 0);
  if (sizes?.["320k"]) return create("mp3", sizes["320k"], 320000, 0, 0);
  if (sizes?.["128k"]) return create("mp3", sizes["128k"], 128000, 0, 0);
  return undefined;
};

/**
 * 将 KG 歌曲转换为统一 Track 对象
 * @param song - KG 歌曲对象
 * @returns Track 实例
 */
export const kgSongToTrack = (song: KGSong): Track => {
  const durationMs = song.duration;
  const audio = kgTrackQuality(song, durationMs);
  const albumId = Number(song.albumId) > 0 ? String(song.albumId) : undefined;

  // KG 歌手详情支持按名称查询，部分搜索结果只返回歌手名
  const artists = song.artists?.length
    ? song.artists.map((a) => ({
        id: Number(a.id) > 0 ? String(a.id) : a.name || undefined,
        name: a.name,
      }))
    : song.artist
      ? [
          {
            id: Number(song.artistId) > 0 ? String(song.artistId) : song.artist,
            name: song.artist,
          },
        ]
      : [];

  return {
    id: song.hash || song.id,
    extId: String(song.albumAudioId ?? song.id),
    source: "kugou",
    title: song.name,
    artists,
    album:
      song.album || albumId
        ? {
            id: albumId,
            name: song.album,
            cover: song.cover,
            artist: song.albumArtist,
            year: song.year,
          }
        : undefined,
    disc: song.disc,
    discTitle: song.discTitle,
    track: song.track,
    year: song.year,
    duration: durationMs,
    quality: audio?.quality,
    fileSize: audio?.fileSize,
    fee: kgTrackFee(song),
    explicit: song.explicit || undefined,
    cover: song.cover,
    coverOriginal: song.coverOriginal,
  };
};

/**
 * 将 KG 歌曲列表批量转换为统一 Track 列表
 * @param songs - KG 歌曲数组
 * @returns Track 数组
 */
export const kgSongsToTracks = (songs: KGSong[] | undefined): Track[] =>
  songs?.map(kgSongToTrack) ?? [];
