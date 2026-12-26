import { kgRequest } from "../core/request";
import { normalizeKGSong, type KGResourceSong } from "../core/song";
import type { KGParams } from "../core/types";

interface SongInfo {
  hash?: string;
  audio_id?: number;
  album_audio_id?: number;
  albumid?: number;
  songName?: string;
  singerName?: string;
  authors?: KGResourceSong["authors"];
  album_img?: string;
  trans_param?: KGResourceSong["trans_param"];
  pay_type?: number;
  privilege?: number;
  timeLength?: number;
  fileSize?: number;
  extra?: {
    "128timelength"?: number;
    "128filesize"?: number;
    "320hash"?: string;
    "320filesize"?: number;
    sqhash?: string;
    sqfilesize?: number;
    highhash?: string;
    highfilesize?: number;
  };
}

/**
 * 仅从 KG 官方歌曲页提取曲目标识，不执行页面脚本
 * @param path - 经过校验的 song 或 mixsong 路径
 * @returns 原始歌曲哈希及链接对应的专辑信息
 */
const readSongPage = async (path: string) => {
  const response = await fetch("https://www.kugou.com/" + path + ".html", {
    redirect: "error",
    signal: AbortSignal.timeout(8000),
  });
  if (!response.ok) return;
  const html = await response.text();
  const data = html.match(/\bvar\s+dataFromSmarty\s*=\s*(\[.*?\])\s*[,;]/)?.[1];
  if (!data) return;
  const [song] = JSON.parse(data) as Array<{
    hash?: string;
    album_id?: number;
    mixsongid?: number;
  }>;
  const album = html.match(/class="albumName\b[^>]*>[^]*?<a\b[^>]*>([^<]+)<\/a>/)?.[1];
  return { hash: song?.hash, albumId: song?.album_id, mixId: song?.mixsongid, album };
};

/**
 * 按 KG 歌曲哈希或分享页短码读取元数据，播放权限仍由播放接口判定
 * @param params - 歌曲标识
 * @returns 仅含歌曲资料的统一结果
 */
export const song_info = async (params: KGParams) => {
  const id = String(params.id ?? params.hash ?? "").trim();
  const page = /^(?:mixsong|song)\/[a-z0-9]{1,16}$/i.test(id) ? await readSongPage(id) : undefined;
  const hash = (page?.hash ?? id).toLowerCase();
  if (!/^[a-f0-9]{32}$/.test(hash)) return { code: 404, message: "KG 歌曲不存在" };
  const url = new URL("https://m.kugou.com/app/i/getSongInfo.php");
  url.searchParams.set("cmd", "playInfo");
  url.searchParams.set("hash", hash);
  if (page?.albumId) url.searchParams.set("album_id", String(page.albumId));
  const raw = await kgRequest<SongInfo>(url.href);
  if (!raw.songName || raw.hash?.toLowerCase() !== hash) {
    return { code: 404, message: "KG 歌曲不存在" };
  }
  const extra = raw.extra;
  const song = normalizeKGSong({
    base: {
      audio_id: raw.audio_id,
      album_audio_id: page?.mixId || raw.album_audio_id,
      audio_name: raw.songName,
      album_id: page?.albumId || raw.albumid,
      author_name: raw.singerName,
    },
    authors: raw.authors,
    album_info: { album_name: page?.album, cover: raw.album_img },
    audio_info: {
      hash,
      filesize: extra?.["128filesize"] || raw.fileSize,
      timelength: extra?.["128timelength"] || (raw.timeLength ?? 0) * 1000,
      hash_320: extra?.["320hash"],
      filesize_320: extra?.["320filesize"],
      hash_flac: extra?.sqhash,
      filesize_flac: extra?.sqfilesize,
      hash_high: extra?.highhash,
      filesize_high: extra?.highfilesize,
    },
    trans_param: raw.trans_param,
    copyright: { privilege: raw.privilege },
    deprecated: { pay_type: raw.pay_type },
  });
  return { code: 200, song };
};
