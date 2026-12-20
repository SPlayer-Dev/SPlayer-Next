import type { Album, Track } from "@shared/types/player";

/**
 * 从专辑资料补齐曲目的发行年份和专辑歌手，保留曲目已有信息
 * @param album - 当前专辑
 * @param tracks - 已转换的曲目
 */
export const completeAlbumTracks = (album: Album, tracks: Track[]): Track[] =>
  tracks.map((track) => ({
    ...track,
    year: track.year ?? album.year,
    album: track.album
      ? {
          ...track.album,
          artist: track.album.artist ?? album.artist,
          year: track.album.year ?? album.year,
        }
      : album,
  }));
