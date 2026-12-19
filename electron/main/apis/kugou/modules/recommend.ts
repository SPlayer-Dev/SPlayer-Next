import { getSessionVersion } from "@main/services/platformSessions";
import type { KGSong } from "@shared/types/platform/kugou";
import { beijingCheckInDay } from "@shared/utils/platform/checkIn";
import { getKgAppid, getKgClientver } from "../core/config";
import { getKugouSession } from "../core/credentials";
import { getDeviceMid, signParamsKey } from "../core/crypto";
import { kgGatewayRequest } from "../core/request";
import { normalizeKGSong, type KGAudioInfo } from "../core/song";
import type { KGParams } from "../core/types";

/** 日推、私人 FM 和歌曲种子推荐共用的 KG 曲目字段 */
interface RecommendedSong extends KGAudioInfo {
  songid?: number;
  songname?: string;
  mixsongid?: string;
  album_id?: string;
  album_name?: string;
  author_name?: string;
  singerinfo?: Array<{ id?: string; name?: string }>;
  sizable_cover?: string;
  time_length?: number;
  file_size?: number;
  privilege?: number;
  pay_type?: number;
  trans_param?: { union_cover?: string; songname_suffix?: string };
  rec_song_info?: { songid?: string };
}

interface Recommendation {
  status: number;
  data?: {
    creation_date?: string;
    song_list?: RecommendedSong[];
  };
}

/** 网关允许游客读取，个人推荐仅对当前登录账号开放 */
const account = () => {
  const { userid, token, vip_type } = getKugouSession();
  if (!userid || !token) throw new Error("未登录 KG 账号");
  return { userid, token, vip_type, version: getSessionVersion("kugou") };
};

/**
 * 只输出曲目信息，KG 推荐时长以秒返回，播放曲目需保留专辑曲目编号
 * @param rows - KG 的推荐条目
 * @returns 按原顺序去重后的歌曲
 */
const normalizeSongs = (rows: RecommendedSong[]): KGSong[] => {
  const songs: KGSong[] = [];
  const seen = new Set<string>();
  for (const row of rows) {
    const hash = row.hash_128 || row.hash;
    if (!hash || !/^[a-f0-9]{32}$/i.test(hash) || !row.songname || seen.has(hash.toUpperCase()))
      continue;
    seen.add(hash.toUpperCase());
    const mixId = Number(row.mixsongid);
    songs.push(
      normalizeKGSong({
        base: {
          audio_id: row.songid,
          album_audio_id: Number.isSafeInteger(mixId) && mixId > 0 ? mixId : undefined,
          audio_name: row.songname,
          album_id: row.album_id,
          author_name: row.author_name,
        },
        audio_info: {
          hash,
          filesize: row.filesize_128 || row.file_size,
          hash_320: row.hash_320,
          filesize_320: row.filesize_320,
          hash_flac: row.hash_flac,
          filesize_flac: row.filesize_flac,
          timelength: (row.time_length ?? 0) * 1000,
        },
        album_info: { album_name: row.album_name, cover: row.sizable_cover },
        authors: row.singerinfo?.map((item) => ({ author_id: item.id, author_name: item.name })),
        trans_param: row.trans_param,
        deprecated: { pay_type: row.pay_type },
        copyright: { privilege: row.privilege },
      }),
    );
  }
  return songs;
};

/**
 * KG 首页游客推荐不携带登录信息，登录后的日推按北京时间检查日期
 * @param params - 是否仅请求公开推荐
 */
export const recommend_songs = async ({ guest }: KGParams = {}) => {
  const version = guest === true ? getSessionVersion("kugou") : account().version;
  const { status, data } = await kgGatewayRequest<Recommendation>("/everyday_song_recommend", {
    method: "POST",
    anonymous: guest === true,
    params: { platform: "ios" },
    headers: { "x-router": "everydayrec.service.kugou.com" },
  });
  if (version !== getSessionVersion("kugou")) throw new Error("KG 账号已切换");
  if (
    status !== 1 ||
    !Array.isArray(data?.song_list) ||
    data.creation_date !== beijingCheckInDay().replaceAll("-", "")
  )
    throw new Error("KG 今日推荐暂不可用");
  return { songs: normalizeSongs(data.song_list) };
};

/** 两类电台的请求体使用毫秒时间戳，与网关查询串的秒级时间区分 */
const radioParams = () => {
  const clienttime = Date.now();
  return {
    clienttime,
    key: signParamsKey(clienttime),
    appid: getKgAppid(),
    clientver: getKgClientver(),
    mid: getDeviceMid(),
    platform: "ios",
    area_code: 1,
  };
};

/** 获取 KG 私人 FM 下一批歌曲，不接受渲染端传入的账号或行为指令 */
export const personal_fm = async () => {
  const { userid, token, vip_type, version } = account();
  const { status, data } = await kgGatewayRequest<Recommendation>("/v2/personal_recommend", {
    method: "POST",
    headers: { "x-router": "persnfm.service.kugou.com" },
    data: {
      ...radioParams(),
      action: "play",
      mode: "normal",
      recommend_source_locked: 0,
      song_pool_id: 0,
      callerid: 0,
      m_type: 1,
      remain_songcnt: 0,
      is_overplay: 0,
      userid,
      kguid: userid,
      token,
      vip_type,
    },
  });
  if (version !== getSessionVersion("kugou")) throw new Error("KG 账号已切换");
  if (status !== 1 || !Array.isArray(data?.song_list)) throw new Error("KG 私人 FM 曲目无效");
  return { songs: normalizeSongs(data.song_list) };
};

/**
 * 根据专辑曲目编号推荐相近歌曲，排除平台混入的随机推荐
 * @param params - 本轮已选种子的 KG 专辑曲目编号
 */
export const ai_recommend = async ({ ids }: KGParams) => {
  if (
    !Array.isArray(ids) ||
    !ids.length ||
    ids.length > 10 ||
    ids.some((id) => !Number.isSafeInteger(id) || id <= 0)
  )
    throw new Error("KG 心动模式种子无效");
  const { userid, version } = account();
  const { status, data } = await kgGatewayRequest<Recommendation>("/recommend", {
    method: "POST",
    headers: { "x-router": "songlistairec.kugou.com" },
    data: {
      ...radioParams(),
      userid,
      // client_playlist 不能保证排除已播放项，播放历史留在本地去重
      client_playlist: [],
      source_type: 2,
      playlist_ver: 2,
      recommend_source: [...new Set(ids)].map((ID) => ({ ID })),
    },
  });
  if (version !== getSessionVersion("kugou")) throw new Error("KG 账号已切换");
  if (status !== 1 || !Array.isArray(data?.song_list)) throw new Error("KG 心动模式请求失败");
  // 种子输入是专辑曲目编号，返回的关联来源为歌曲编号，随机推荐该字段为 0
  const related = data.song_list.filter((row) => {
    const source = Number(row.rec_song_info?.songid);
    return Number.isSafeInteger(source) && source > 0;
  });
  return { songs: normalizeSongs(related) };
};
