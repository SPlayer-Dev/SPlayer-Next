import type { Album, Artist, AudioQuality, Playlist, Track } from "@shared/types/player";
import type { UserSubcount } from "@/types/user";
import type { NeteaseSong } from "@shared/types/platform/netease";

/** NCM mark 位标识中的脏标（1 << 20） */
const NETEASE_EXPLICIT_MARK = 1 << 20;

interface NeteaseError {
  code?: number;
  message?: string;
  msg?: string;
}

/**
 * 校验 NCM 接口响应
 * code !== 200 时抛 Error，message 取自 body.message / body.msg
 */
export const ensureOk = <T>(body: T): T => {
  const meta = body as NeteaseError | null | undefined;
  if (!meta || meta.code !== 200) {
    throw new Error(meta?.message ?? meta?.msg ?? "");
  }
  return body;
};

/**
 * 给封面 URL 拼尺寸
 * @param url - 封面原始 URL
 * @param size - 期望像素边长，默认 300
 */
export const withPicSize = (url: string | undefined, size = 300): string | undefined => {
  if (!url) return undefined;
  if (url.includes("?param=")) return url;
  return `${url}?param=${size}y${size}`;
};

/**
 * 根据 song 对象选择最佳音质
 * @param song - 原始 song 对象
 * @returns 最佳音质
 */
const pickQuality = (song: NeteaseSong): AudioQuality | undefined => {
  if (song.hr) {
    return {
      codec: "flac",
      sampleRate: Math.max(song.hr.sr ?? 0, 96000),
      bitsPerSample: 24,
      bitRate: song.hr.br,
      channels: 2,
    };
  }
  if (song.sq) {
    return {
      codec: "flac",
      sampleRate: song.sq.sr,
      bitsPerSample: 16,
      bitRate: song.sq.br,
      channels: 2,
    };
  }
  const mp3 = song.h ?? song.m ?? song.l;
  if (mp3) {
    return {
      codec: "mp3",
      sampleRate: mp3.sr,
      bitsPerSample: 16,
      bitRate: mp3.br,
      channels: 2,
    };
  }
  return undefined;
};

/**
 * 解析碟片字段，接口可能返回 "01"、"CD2" 或 "1 碟片名称"
 * @param cd - 原始 cd 字段
 * @returns 碟号与碟片名称
 */
const parseDisc = (cd: string | undefined): Pick<Track, "disc" | "discTitle"> => {
  const match = cd?.trim().match(/^(?:cd|disc)?\s*(\d+)\s*(.*)$/i);
  if (!match) return {};
  return { disc: Number(match[1]) || undefined, discTitle: match[2] || undefined };
};

/**
 * 解析毫秒时间戳对应的发行年份
 * @param publishTime - 发行时间（Unix ms）
 * @returns 有效年份，缺失或无效时返回 undefined
 */
const parsePublishYear = (publishTime: number | undefined): number | undefined => {
  if (!publishTime || !Number.isFinite(publishTime)) return undefined;
  const year = new Date(publishTime).getFullYear();
  return year >= 1800 && year <= 9999 ? year : undefined;
};

/**
 * song → 应用层 Track
 * @param song - 原始 song 对象
 * @returns 统一 Track 对象
 */
export const songToTrack = (song: NeteaseSong): Track => {
  // 兼容旧字段
  const album = song.al ?? song.album;
  const ar = song.ar ?? song.artists ?? [];
  const aliasList = song.alia ?? song.alias;
  const cover = withPicSize(album?.picUrl);
  const coverOriginal = withPicSize(album?.picUrl, 1024);
  const comment = aliasList?.find((s) => s?.trim()) ?? undefined;
  const year = parsePublishYear(song.publishTime ?? album?.publishTime);
  const track = song.no && song.no > 0 ? song.no : undefined;
  return {
    id: String(song.id),
    source: "netease",
    title: song.name,
    comment,
    artists: ar
      .filter((artist) => artist.name?.trim())
      .map((artist) => ({ id: String(artist.id), name: artist.name.trim() })),
    album: album ? { id: String(album.id), name: album.name, cover, year } : undefined,
    ...parseDisc(song.cd),
    track,
    year,
    duration: song.dt ?? song.duration ?? 0,
    cover,
    coverOriginal,
    quality: pickQuality(song),
    fee: song.fee,
    explicit: song.mark != null && (song.mark & NETEASE_EXPLICIT_MARK) !== 0 ? true : undefined,
    cloud: song.pc != null ? true : undefined,
  };
};

/**
 *  songs 列表 → Track 列表，空/缺省安全
 * @param songs - 接口返回的 songs 数组
 */
export const songsToTracks = (songs: NeteaseSong[] | undefined | null): Track[] =>
  songs?.map(songToTrack) ?? [];

/**
 * 应用层 Track → NCM 原始 song 对象
 * 桌面端心动模式的 starPlaylist 需要原始 NCM 结构
 * @param track - 应用层曲目
 */
export const trackToNeteaseSong = (track: Track): NeteaseSong => ({
  id: Number(track.id),
  name: track.title,
  ar: track.artists.map((artist) => ({ id: Number(artist.id) || 0, name: artist.name })),
  ...(track.album
    ? {
        al: {
          id: Number(track.album.id) || 0,
          name: track.album.name,
          picUrl: track.coverOriginal ?? track.cover ?? "",
        },
      }
    : {}),
  dt: track.duration,
  fee: track.fee ?? 0,
});

/**
 * 找到第一首可直接播放的曲目，跳过仅购买的曲目
 * @param tracks - 候选曲目
 * @returns 曲目 id；没有可播放曲目时返回 undefined
 */
export const firstPlayableId = (tracks: readonly Track[]): string | undefined =>
  tracks.find((track) => track.fee !== 4)?.id;

/**
 * 歌单条目 → 应用层 Playlist
 * 适用 `/user/playlist` 与 `/playlist/detail` 的 playlist 字段
 */
export const toPlaylist = (raw: any): Playlist => ({
  id: String(raw.id),
  name: raw.name,
  cover: withPicSize(raw.coverImgUrl),
  description: raw.description,
  trackCount: raw.trackCount,
  owner: raw.creator?.nickname,
});

/** 收藏专辑（/album/sublist 元素）→ 应用层 Album */
export const toAlbum = (raw: any): Album => ({
  id: String(raw.id),
  name: raw.name,
  cover: withPicSize(raw.picUrl),
  artist: raw.artists?.map((a: { name: string }) => a.name).join(" / ") ?? raw.artist?.name,
  trackCount: raw.size,
  year: raw.publishTime ? new Date(raw.publishTime).getFullYear() : undefined,
});

/** 收藏歌手（/artist/sublist 元素）→ 应用层 Artist */
export const toArtist = (raw: any): Artist => ({
  id: String(raw.id),
  name: raw.name,
  avatar: withPicSize(raw.img1v1Url ?? raw.picUrl),
  albumCount: raw.albumSize,
});

/** 订阅计数（/user/subcount）→ 应用层 UserSubcount */
export const toSubcount = (raw: any): UserSubcount => ({
  createdPlaylistCount: raw.createdPlaylistCount ?? 0,
  subPlaylistCount: raw.subPlaylistCount ?? 0,
  artistCount: raw.artistCount ?? 0,
});
