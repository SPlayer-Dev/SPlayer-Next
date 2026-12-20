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
 * 按 QM 曲库文件标记音质，未知采样率和位深留给解码器读取
 * @param song - QM 歌曲
 * @returns 音质和对应文件大小
 */
const qqTrackQuality = (song: QMSong): { quality: AudioQuality; fileSize: number } | undefined => {
  const create = trackQuality(song.duration);
  const {
    sizeHiRes = 0,
    sizeFlac = 0,
    sizeApe = 0,
    size320 = 0,
    sizeOgg = 0,
    size128 = 0,
    size96 = 0,
  } = song;
  if (sizeHiRes > 0) {
    return create("flac", sizeHiRes, 0, song.hiResBitDepth ?? 0, song.hiResSampleRate ?? 0);
  }
  if (sizeFlac > 0) return create("flac", sizeFlac, 0, 0, 0);
  if (sizeApe > 0) return create("ape", sizeApe, 0, 0, 0);
  if (size320 > 0) return create("mp3", size320, 320000, 0, 0);
  if (sizeOgg > 0) return create("ogg", sizeOgg, 192000, 0, 0);
  if (size128 > 0) return create("mp3", size128, 128000, 0, 0);
  if (size96 > 0) return create("aac", size96, 96000, 0, 0);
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
