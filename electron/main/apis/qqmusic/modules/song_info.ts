import { qmRequest } from "../core/request";
import { normalizeQMSong, type QMAudioInfo } from "../core/song";
import type { QMModule } from "../core/types";

/**
 * 按歌曲 MID 或数字 ID 取得 QM 曲目与媒体文件信息
 * @param id - 分享链接或曲库中的歌曲标识
 * @returns 单曲原始详情，找不到时为 undefined
 */
export const fetchQMSongInfo = async (id: string): Promise<QMAudioInfo | undefined> => {
  if (!/^[a-zA-Z0-9]+$/.test(id)) return undefined;
  const numeric = /^\d+$/.test(id);
  if (numeric && (!Number.isSafeInteger(Number(id)) || Number(id) <= 0)) return undefined;
  const data = await qmRequest<{ track_info?: QMAudioInfo }>(
    "music.pf_song_detail_svr",
    "get_song_detail_yqq",
    { song_type: 0, ...(numeric ? { song_id: Number(id) } : { song_mid: id }) },
    { session: false },
  );
  return data?.track_info;
};

/**
 * 将分享链接的单曲详情与搜索结果对齐，同时保留原有插件使用的文件字段
 * @param params - 包含 MID 或数字 ID 的查询参数
 * @returns 归一化歌曲及原始文件元数据
 */
const songInfo: QMModule = async (params) => {
  const track = await fetchQMSongInfo(String(params.mid ?? params.id ?? "").trim());
  if (!track?.mid) return { code: 404, message: "歌曲不存在" };
  return { code: 200, song: { ...normalizeQMSong(track), file: track.file } };
};

export default songInfo;
