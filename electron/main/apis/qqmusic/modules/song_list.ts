import { getSessionVersion } from "@main/services/platformSessions";
import { qmRequest } from "../core/request";
import { normalizeQMSong, type QMAudioInfo } from "../core/song";
import type { QMModule } from "../core/types";

/** 歌单归属和账号内部标识仅在主进程校验 */
interface Directory {
  id: number;
  dirid: number;
  host_uin: number;
  encrypt_uin?: string;
  owndir: number;
  dir_show: number;
  mtime: number;
  song_update_time: number;
  picurl: string;
  picurl2: string;
  vec_tagid: number[];
  title: string;
  desc: string;
  host_nick: string;
  listennum: number;
  songnum?: number;
}

interface DissResponse {
  code: number;
  subcode: number;
  dirinfo: Directory;
  songlist: QMAudioInfo[];
  total_song_num?: number;
  hasmore?: number;
  encrypt_login?: string;
}

/**
 * 读取 QM 公开歌单、个人歌单或每日推荐的一页，按原始条目数翻页
 * @param id - 公开歌单 ID，用个人目录定位时允许传 0
 * @param limit - 本页请求数量
 * @param offset - 起始偏移
 * @param dirId - 账号内的目录编号
 * @returns 歌单原始信息、规范化曲目和下一页位置
 */
export const fetchSongList = async (id: string, limit: number, offset: number, dirId?: number) => {
  if (
    !/^\d+$/.test(id) ||
    !Number.isSafeInteger(Number(id)) ||
    (!Number(id) && dirId === undefined) ||
    !Number.isSafeInteger(limit) ||
    limit < 1 ||
    limit > 1000 ||
    !Number.isSafeInteger(offset) ||
    offset < 0 ||
    (dirId !== undefined && (!Number.isSafeInteger(dirId) || dirId < 0))
  )
    throw new Error("QM 歌单参数无效");

  const data = await qmRequest<DissResponse>(
    "music.srfDissInfo.DissInfo",
    "CgiGetDiss",
    {
      disstid: Number(id),
      ...(dirId === undefined ? {} : { dirid: dirId }),
      song_begin: offset,
      song_num: limit,
    },
    { session: false },
  );
  const info = data?.dirinfo;
  if (
    data?.code !== 0 ||
    data.subcode !== 0 ||
    !info?.id ||
    (id !== "0" && String(info.id) !== id) ||
    !Array.isArray(data.songlist)
  )
    throw new Error("QM 歌单不可访问");
  const total = data.total_song_num ?? info.songnum;
  const end = offset + data.songlist.length;
  if (typeof total !== "number" || !Number.isSafeInteger(total) || end > total)
    throw new Error("QM 歌单总数无效");
  // 按未过滤的歌曲数校验末页，不能把中途截断的列表用于删除确认
  const hasMore = end < total;
  if (
    (dirId !== undefined && info.songnum != null && info.songnum !== total) ||
    (hasMore && end === offset) ||
    (data.hasmore != null && Boolean(data.hasmore) !== hasMore)
  )
    throw new Error("QM 歌单分页异常");
  const songs = data.songlist
    .filter((song) => song?.mid && (song.title || song.name))
    .map((song) => normalizeQMSong(song));
  return {
    info,
    songs,
    total,
    encryptedLogin: data.encrypt_login,
    nextOffset: hasMore ? end : undefined,
  };
};

/** 仅将公开元数据和歌曲交给渲染层，旧调用未指定分页时仍返回整张歌单 */
const songList: QMModule = async ({ id, offset = 0, limit }) => {
  const version = getSessionVersion("qqmusic");
  const page = await fetchSongList(String(id), Number(limit ?? 500), Number(offset));
  const { info, songs, total } = page;
  let { nextOffset } = page;
  while (limit === undefined && nextOffset !== undefined) {
    if (version !== getSessionVersion("qqmusic")) throw new Error("QM 账号已切换");
    const more = await fetchSongList(String(id), 500, nextOffset);
    if (more.total !== total || more.info.song_update_time !== info.song_update_time)
      throw new Error("QM 歌单已更新，请刷新");
    songs.push(...more.songs);
    nextOffset = more.nextOffset;
  }
  return {
    code: 200,
    id: String(info.id),
    name: info.title,
    description: info.desc,
    creator: info.host_nick,
    cover: info.picurl || info.picurl2,
    playCount: info.listennum,
    total,
    songs,
    nextOffset,
  };
};

export default songList;
