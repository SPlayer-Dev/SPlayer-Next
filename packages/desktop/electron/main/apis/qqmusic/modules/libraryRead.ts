import { getSessionVersion } from "@main/services/platformSessions";
import type { QMAlbumItem, QMArtistItem } from "@shared/types/platform/qqmusic";
import type {
  QMCollectionPage,
  QMLibraryPlaylist,
  QMLibraryTracks,
} from "@shared/types/platform/qqmusicLibrary";
import { formatSingerName } from "../core/config";
import { hasQMCredential } from "../core/credential";
import { getQQMusicCookies, getQQMusicUin, qmRequest } from "../core/request";
import type { QMParams } from "../core/types";
import { fetchSongList } from "./song_list";

const PAGE_SIZE = 50;

/** 确认请求仍属于原登录，拒绝游客和切号后到达的旧操作 */
export const requireAccount = (userId: unknown, version?: number) => {
  const current = getSessionVersion("qqmusic");
  const cookies = getQQMusicCookies();
  if (
    (version !== undefined && version !== current) ||
    typeof userId !== "string" ||
    userId !== getQQMusicUin() ||
    !/^[1-9]\d*$/.test(userId) ||
    !hasQMCredential(cookies)
  )
    throw new Error("QM 账号已切换或未登录");
  return current;
};

/** 手动导入的会话可能不含加密账号，从本人喜欢歌单读取且仅在主进程使用 */
export const encryptedUser = async () => {
  const euin = getQQMusicCookies().euin || (await fetchSongList("0", 1, 0, 201)).encryptedLogin;
  if (!euin) throw new Error("QM 无法确认当前账号");
  return euin;
};

/** 禁止越界翻页 */
const readOffset = (value: unknown): number => {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0)
    throw new Error("QM 分页参数无效");
  return value;
};

/** 按实际返回条数翻页，禁止空页重复请求 */
const nextPage = (offset: number, count: number, more: boolean | number) => {
  if (!more) return undefined;
  if (!count) throw new Error("QM 收藏列表不完整");
  return offset + count;
};

interface CreatedList {
  tid: number;
  dirId: number;
  dirName: string;
  uin: string;
  nick: string;
  desc: string;
  songNum: number;
  picUrl: string;
  albumPicUrl?: string;
  updateTime: number;
  invalid: boolean;
}

/** QM 的 201 至 206 为内置目录，不可按普通歌单编辑 */
export const systemList = (dirId: number) => dirId >= 201 && dirId <= 206;

/** 每次写入前也需核对账号目录与公开编号的对应关系 */
export const createdLists = async (userId: unknown): Promise<CreatedList[]> => {
  const version = requireAccount(userId);
  const data = await qmRequest<{ bFinish: boolean; v_playlist: CreatedList[] }>(
    "music.musicasset.PlaylistBaseRead",
    "GetPlaylistByUin",
    { uin: userId },
    { session: false },
  );
  requireAccount(userId, version);
  if (!data?.bFinish || !Array.isArray(data.v_playlist)) throw new Error("QM 个人歌单不完整");
  return data.v_playlist.filter(
    (row) =>
      !row.invalid &&
      row.uin === userId &&
      Number.isSafeInteger(row.tid) &&
      row.tid > 0 &&
      Number.isSafeInteger(row.dirId) &&
      row.dirId > 0 &&
      (row.dirId === 201 || !systemList(row.dirId)),
  );
};

interface FavoriteList {
  tid: number;
  name: string;
  nickname: string;
  logo: string;
  albumPicUrl?: string;
  songnum: number;
}

interface FavoriteAlbum {
  mid: string;
  name: string;
  songnum: number;
  v_singer: Array<{ name: string }>;
}

interface Favorites<T> {
  hasmore: number;
  hide: boolean;
  v_list: T[];
}

/** 首次同时读取本人歌单，后续偏移量仅针对收藏列表 */
export const userPlaylist = async (
  params: QMParams,
): Promise<QMCollectionPage<QMLibraryPlaylist>> => {
  const { userId } = params;
  const version = requireAccount(userId);
  const offset = readOffset(params.offset);
  const uin = await encryptedUser();
  requireAccount(userId, version);
  const [created, fav] = await Promise.all([
    offset === 0 ? createdLists(userId) : [],
    qmRequest<Favorites<FavoriteList>>(
      "music.musicasset.PlaylistFavRead",
      "CgiGetPlaylistFavInfo",
      { uin, offset, size: PAGE_SIZE },
      { session: false },
    ),
  ]);
  requireAccount(userId, version);
  if (fav?.hide || !Array.isArray(fav?.v_list)) throw new Error("QM 收藏歌单响应无效");
  const items: QMLibraryPlaylist[] = created.map((row) => ({
    id: String(row.tid),
    dirId: row.dirId,
    name: row.dirName,
    creator: row.nick,
    cover: row.picUrl || row.albumPicUrl,
    description: row.desc,
    trackCount: row.songNum,
    revision: row.updateTime > 0 ? row.updateTime * 1000 : undefined,
  }));
  for (const row of fav.v_list) {
    if (!row.tid || !row.name) continue;
    items.push({
      id: String(row.tid),
      name: row.name,
      creator: row.nickname,
      cover: row.logo || row.albumPicUrl,
      trackCount: row.songnum,
    });
  }
  return { items, nextOffset: nextPage(offset, fav.v_list.length, fav.hasmore) };
};

/** 收藏专辑按 MID 跳转，收藏写入另由主进程核对数字 ID */
export const userAlbums = async (params: QMParams): Promise<QMCollectionPage<QMAlbumItem>> => {
  const { userId } = params;
  const version = requireAccount(userId);
  const offset = readOffset(params.offset);
  const euin = await encryptedUser();
  requireAccount(userId, version);
  const data = await qmRequest<Favorites<FavoriteAlbum>>(
    "music.musicasset.AlbumFavRead",
    "CgiGetAlbumFavInfo",
    { euin, offset, size: PAGE_SIZE },
    { session: false },
  );
  if (data?.hide || !Array.isArray(data?.v_list)) throw new Error("QM 收藏专辑响应无效");
  return {
    items: data.v_list
      .filter((row) => row.mid && row.name)
      .map((row) => ({
        id: row.mid,
        name: row.name,
        artist: formatSingerName(row.v_singer),
        trackCount: row.songnum,
      })),
    nextOffset: nextPage(offset, data.v_list.length, data.hasmore),
  };
};

/** 歌手关注关系使用歌手 MID，避免混入社交账号 */
export const userFollow = async (params: QMParams): Promise<QMCollectionPage<QMArtistItem>> => {
  const { userId } = params;
  const version = requireAccount(userId);
  const offset = readOffset(params.offset);
  const euin = await encryptedUser();
  requireAccount(userId, version);
  const data = await qmRequest<{
    List: Array<{ MID: string; Name: string; AvatarUrl: string }>;
    HasMore: boolean;
    LockFlag: number;
  }>(
    "music.concern.RelationList",
    "GetFollowSingerList",
    { HostUin: euin, From: offset, Size: PAGE_SIZE },
    { session: false },
  );
  if (data?.LockFlag || !Array.isArray(data?.List)) throw new Error("QM 关注歌手响应无效");
  return {
    items: data.List.filter((row) => row.MID && row.Name).map((row) => ({
      id: row.MID,
      name: row.Name,
      cover: row.AvatarUrl,
    })),
    nextOffset: nextPage(offset, data.List.length, data.HasMore),
  };
};

/** 核对本人目录，私密歌单可能不公开创建者编号 */
export const personalPage = async (
  { userId, id, dirId }: QMParams,
  offset: number,
  limit: number,
) => {
  const version = requireAccount(userId);
  if (
    typeof id !== "string" ||
    !/^[1-9]\d*$/.test(id) ||
    !Number.isSafeInteger(Number(id)) ||
    typeof dirId !== "number" ||
    !Number.isSafeInteger(dirId) ||
    dirId < 1
  )
    throw new Error("QM 个人歌单编号无效");
  const result = await fetchSongList(id, limit, offset, dirId);
  requireAccount(userId, version);
  const { info } = result;
  // 部分账号的数字 UIN 超出安全整数范围，必须以服务端返回的完整加密标识核对
  const ownerMatches = Number.isSafeInteger(info.host_uin)
    ? info.host_uin === 0 || String(info.host_uin) === userId
    : !!info.encrypt_uin && info.encrypt_uin === result.encryptedLogin;
  if (String(info.id) !== id || info.dirid !== dirId || info.owndir !== 1 || !ownerMatches)
    throw new Error("QM 个人歌单归属不匹配");
  return result;
};

/** 只传递歌曲、数量和分页信息，不向渲染层暴露账号标识 */
export const userPlaylistTracks = async (params: QMParams): Promise<QMLibraryTracks> => {
  const { songs, total, nextOffset, info } = await personalPage(
    params,
    readOffset(params.offset),
    params.metadataOnly === true ? 1 : 200,
  );
  return {
    name: info.title,
    description: info.desc,
    songs,
    total,
    nextOffset,
    revision: (info.song_update_time || info.mtime) * 1000,
  };
};
