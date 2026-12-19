import { qmRequest } from "../core/request";
import type { QMModule, QMParams } from "../core/types";
import {
  createdLists,
  encryptedUser,
  personalPage,
  requireAccount,
  systemList,
} from "./libraryRead";

export { userAlbums, userFollow, userPlaylist, userPlaylistTracks } from "./libraryRead";

// 写入超时可能已经生效，不能自动刷新凭据或重放
const WRITE = { session: false, retry: false, autoRefresh: false, signed: true };

interface PlaylistReceipt {
  retCode: number;
  code?: number;
  subcode?: number;
  result?: { dirId: number; tid: number };
}

/** 网关成功不代表目录或曲目写入成功 */
const checkReceipt = (data: PlaylistReceipt) => {
  if (data?.retCode !== 0 || data.code || data.subcode) throw new Error("QM 歌单操作未确认");
};

/** 仅操作当前账号中编号和目录均匹配的歌单，喜欢目录仅允许增删歌曲 */
const writableList = async (params: QMParams, allowLiked: boolean) => {
  const lists = await createdLists(params.userId);
  const list = lists.find((row) => row.dirId === params.dirId && String(row.tid) === params.id);
  if (!list || (systemList(list.dirId) && !(allowLiked && list.dirId === 201)))
    throw new Error("QM 歌单已变化或不可编辑");
  if (!allowLiked && params.revision !== undefined && params.revision !== list.updateTime * 1000)
    throw new Error("QM 歌单已更新，请刷新后重新确认");
  return list;
};

/** QM 按 UTF-16 长度限制歌单名称 */
const validName = (name: unknown) => {
  if (typeof name !== "string" || !name.trim() || name.length > 20)
    throw new Error("QM 歌单名称需为 1 至 20 个字符");
  return name;
};

/** 使用明确的可见性创建歌单，回传账号目录编号以便按编号回读 */
export const userPlaylistCreate: QMModule = async ({ userId, name, privateList }) => {
  requireAccount(userId);
  if (typeof privateList !== "boolean") throw new Error("QM 歌单可见性无效");
  const data = await qmRequest<PlaylistReceipt>(
    "music.musicasset.PlaylistBaseWrite",
    "AddPlaylist",
    {
      dirName: validName(name),
      dirDesc: "",
      dirPicUrl: "",
      taglist: "",
      dirShow: privateList ? 2 : 1,
    },
    WRITE,
  );
  checkReceipt(data);
  const dirId = data.result?.dirId;
  if (!dirId || !Number.isSafeInteger(dirId) || dirId < 1 || systemList(dirId))
    throw new Error("QM 未返回新歌单编号");
  return { dirId };
};

/** 全字段编辑前回读最新标签、两种封面和可见性，防止覆盖用户的原有设置 */
export const userPlaylistUpdate: QMModule = async (params) => {
  const version = requireAccount(params.userId);
  const name = validName(params.name);
  const description = params.description;
  if (typeof description !== "string" || description.length > 2000)
    throw new Error("QM 歌单简介最多 2000 个字符");
  const { dirId } = await writableList(params, false);
  requireAccount(params.userId, version);
  const { info } = await personalPage(params, 0, 1);
  if (
    ![1, 2].includes(info.dir_show) ||
    typeof info.picurl !== "string" ||
    typeof info.picurl2 !== "string" ||
    !Array.isArray(info.vec_tagid) ||
    !info.vec_tagid.every(Number.isSafeInteger)
  )
    throw new Error("QM 歌单信息不完整，无法编辑");
  requireAccount(params.userId, version);
  const data = await qmRequest<PlaylistReceipt>(
    "music.musicasset.PlaylistBaseWrite",
    "EditPlaylist",
    {
      dirId,
      mask: 95,
      dirNewName: name,
      dirNewDesc: description,
      dirNewPicUrl: info.picurl,
      dirNewPicUrl2: info.picurl2,
      dirNewtaglist: info.vec_tagid.join(","),
      dirShow: info.dir_show,
    },
    WRITE,
  );
  checkReceipt(data);
};

/** 删除本人自建歌单，目录已被其他歌单复用时拒绝执行 */
export const userPlaylistDelete: QMModule = async (params) => {
  const version = requireAccount(params.userId);
  const { dirId, dirName } = await writableList(params, false);
  requireAccount(params.userId, version);
  checkReceipt(
    await qmRequest<PlaylistReceipt>(
      "music.musicasset.PlaylistBaseWrite",
      "DelPlaylist",
      { dirId, dirName, bFmtUtf8: true },
      WRITE,
    ),
  );
};

/** 批量将曲目 MID 解析为服务端数字编号及写入类型，不信任传入的二级编号 */
const songDetails = async (ids: unknown) => {
  if (
    !Array.isArray(ids) ||
    !ids.length ||
    ids.length > 50 ||
    !ids.every((id) => typeof id === "string" && /^[a-zA-Z0-9]+$/.test(id))
  )
    throw new Error("QM 曲目编号无效");
  const mids = [...new Set<string>(ids)];
  const data = await qmRequest<{ tracks: Array<{ id: number; mid: string; type: number }> }>(
    "music.trackInfo.UniformRuleCtrl",
    "CgiGetTrackInfo",
    { mids, ctx: 0, client: 1, types: mids.map(() => 0), modify_stamp: mids.map(() => 0) },
    { session: false },
  );
  return mids.map((mid) => {
    const song = data?.tracks?.find((item) => item.mid === mid);
    if (!song || !Number.isSafeInteger(song.id) || song.id <= 0 || !Number.isSafeInteger(song.type))
      throw new Error("QM 无法确认待修改的曲目");
    const type = song.type;
    const songType = type === 0 || type === 1 ? 0 : [5, 111, 112, 113].includes(type) ? type : 1;
    return { songId: song.id, songType };
  });
};

/** 只提交指定增量，内置的喜欢目录按账号定位，无需公开歌单编号 */
export const userPlaylistChangeTracks: QMModule = async (params) => {
  const version = requireAccount(params.userId);
  if (typeof params.add !== "boolean") throw new Error("QM 曲目操作无效");
  const v_songInfo = await songDetails(params.ids);
  requireAccount(params.userId, version);
  const { dirId, tid } = await writableList(params, true);
  requireAccount(params.userId, version);
  checkReceipt(
    await qmRequest<PlaylistReceipt>(
      "music.musicasset.PlaylistDetailWrite",
      params.add ? "AddSonglist" : "DelSonglist",
      { dirId, tid: dirId === 201 ? 0 : tid, bFmtUtf8: true, v_songInfo },
      WRITE,
    ),
  );
};

/** 收藏或取消收藏歌单与专辑，各自检查失败编号 */
export const userSubscribe: QMModule = async ({ userId, id, kind, subscribed }) => {
  const version = requireAccount(userId);
  if (typeof id !== "string" || !/^[a-zA-Z0-9]+$/.test(id) || typeof subscribed !== "boolean")
    throw new Error("QM 收藏参数无效");
  if (kind === "album") {
    const album = await qmRequest<{ basicInfo: { albumID: number; albumMid: string } }>(
      "music.musichallAlbum.AlbumInfoServer",
      "GetAlbumDetail",
      { albumMid: id },
      { session: false },
    );
    const info = album?.basicInfo;
    if (info?.albumMid !== id || !Number.isSafeInteger(info.albumID) || info.albumID <= 0)
      throw new Error("QM 专辑标识不匹配");
    requireAccount(userId, version);
    const result = await qmRequest<{ result: number; v_failedAlbumId?: number[] }>(
      "music.musicasset.AlbumFavWrite",
      subscribed ? "FavAlbum" : "CancelFavAlbum",
      { v_albumId: [info.albumID] },
      WRITE,
    );
    if (result?.result !== 0 || result.v_failedAlbumId?.length)
      throw new Error("QM 专辑收藏未确认");
    return;
  }
  if (kind !== "playlist" || !/^[1-9]\d*$/.test(id) || !Number.isSafeInteger(Number(id)))
    throw new Error("QM 收藏歌单编号无效");
  const uin = await encryptedUser();
  requireAccount(userId, version);
  const result = await qmRequest<{ result: number; v_failedPlaylistId?: number[] }>(
    "music.musicasset.PlaylistFavWrite",
    subscribed ? "FavPlaylist" : "CancelFavPlaylist",
    { uin, v_playlistId: [Number(id)] },
    WRITE,
  );
  if (result?.result !== 0 || result.v_failedPlaylistId?.length)
    throw new Error("QM 歌单收藏未确认");
};

/** 仅以歌手 MID 修改歌手关注，不允许从渲染进程指定用户类型 */
export const userFollowArtist: QMModule = async ({ userId, id, follow }) => {
  requireAccount(userId);
  if (typeof id !== "string" || !/^[a-zA-Z0-9]+$/.test(id) || typeof follow !== "boolean")
    throw new Error("QM 关注歌手参数无效");
  const data = await qmRequest<{ code: number }>(
    "Concern.ConcernSystemServer",
    "cgi_concern_user_v2",
    {
      opertype: follow ? 0 : 1,
      source: 0,
      encrypt_singerid: 1,
      userinfo: { usertype: 1, userid: id },
    },
    WRITE,
  );
  if (data?.code !== 0) throw new Error("QM 歌手关注未确认");
};
