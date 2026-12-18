import type { AudioQuality, Track, TrackFee } from "@shared/types/player";
import type { QMSong } from "@shared/types/platform/qqmusic";
import { trackQuality } from "./quality";

/** 生成 QM 专辑封面地址 */
export const qqAlbumCover = (mid: string, size = 300): string =>
  `https://y.gtimg.cn/music/photo_new/T002R${size}x${size}M000${mid}.jpg`;

/** 生成 QM 歌手头像地址 */
export const qqArtistCover = (mid: string, size = 300): string =>
  `https://y.gtimg.cn/music/photo_new/T001R${size}x${size}M000${mid}.jpg`;

/**
 * 将 QM 付费标识转换为应用层等级
 * @param song - QM 歌曲
 * @returns 付费等级
 */
const qqTrackFee = (song: QMSong): TrackFee => {
  if (song.pay?.payalbum === 1) return 4;
  if (song.pay?.payplay === 1) return 1;
  return 0;
};

/**
 * 根据 QM 搜索结果选择最高可用音质
 * @param song - QM 歌曲
 * @returns 音质和对应文件大小
 */
const qqTrackQuality = (song: QMSong): { quality: AudioQuality; fileSize: number } | undefined => {
  const create = trackQuality(song.duration);
  if (song.sizeHiRes) {
    return create(
      "flac",
      song.sizeHiRes,
      0,
      song.hiResBitDepth || 24,
      song.hiResSampleRate || 96000,
    );
  }
  if (song.sizeFlac) return create("flac", song.sizeFlac, 0, 16);
  if (song.sizeApe) return create("ape", song.sizeApe, 0, 16);
  if (song.size320) return create("mp3", song.size320, 320000, 16);
  if (song.sizeOgg) return create("ogg", song.sizeOgg, 0, 16);
  if (song.size128) return create("mp3", song.size128, 128000, 16);
  return undefined;
};

/** 将 QM 的曲目、歌手和专辑 MID 保留到播放器模型 */
export const qqSongToTrack = (song: QMSong): Track => {
  const cover = song.cover || (song.albumMid ? qqAlbumCover(song.albumMid) : undefined);
  const audio = qqTrackQuality(song);
  return {
    id: song.mid || song.id,
    extId: song.mid && song.id !== song.mid ? song.id : undefined,
    mediaId: song.mediaMid || undefined,
    source: "qqmusic",
    title: song.name,
    artists: song.artists?.length
      ? song.artists.map((artist) => ({ id: artist.mid, name: artist.name ?? "" }))
      : song.artist
        ? [{ name: song.artist }]
        : [],
    album: song.album ? { id: song.albumMid, name: song.album, cover, year: song.year } : undefined,
    disc: song.disc,
    track: song.track,
    year: song.year,
    duration: song.duration ?? 0,
    quality: audio?.quality,
    fileSize: audio?.fileSize,
    fee: qqTrackFee(song),
    explicit: song.explicit || undefined,
    cover,
    coverOriginal:
      song.coverOriginal || (song.albumMid ? qqAlbumCover(song.albumMid, 800) : undefined),
  };
};

/** 批量转换 QM 歌曲 */
export const qqSongsToTracks = (songs: QMSong[] | undefined): Track[] =>
  songs?.map(qqSongToTrack) ?? [];
