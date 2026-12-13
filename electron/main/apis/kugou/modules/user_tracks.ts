import type { KGTrackChange } from "@shared/types/platform/kugou";
import { getSessionVersion } from "@main/services/platformSessions";
import { requireKugouSession } from "../core/credentials";
import { kgGatewayRequest } from "../core/request";
import type { KGModule } from "../core/types";
import { writableEntry } from "./user_collection";

/** KG 添加曲目使用文件哈希，移除使用当前歌单独立的文件编号 */
export const userPlaylistChangeTracks: KGModule = async (params) => {
  const { add, tracks } = params;
  if (typeof add !== "boolean" || !Array.isArray(tracks) || !tracks.length)
    throw new Error("KG 曲目参数无效");
  const data = tracks.map((row) => {
    if (!add) {
      if (!Number.isSafeInteger(row.fileid) || row.fileid <= 0) throw new Error("KG 曲目编号无效");
      return { fileid: row.fileid };
    }
    const { name, hash, album_id, mixsongid } = row;
    if (
      typeof hash !== "string" ||
      !/^[a-f0-9]{32}$/i.test(hash) ||
      typeof name !== "string" ||
      !name.trim() ||
      ![album_id, mixsongid].every((n) => Number.isSafeInteger(n) && n >= 0)
    )
      throw new Error("KG 曲目资料无效");
    return { name, hash, album_id, mixsongid, number: 1, size: 0, sort: 0, timelen: 0, bitrate: 0 };
  });
  const { item, version } = await writableEntry(params, true);
  if (version !== getSessionVersion("kugou")) throw new Error("KG 账号已切换");
  const { userid, token } = requireKugouSession(params.userId);
  const { status, data: receipt } = await kgGatewayRequest<{
    status: number;
    data?: KGTrackChange & { userid: number; listid: number; status: number };
  }>(add ? "/cloudlist.service/v6/add_song" : "/v4/delete_songs", {
    method: "POST",
    ...(add
      ? { params: { last_time: Math.floor(Date.now() / 1000), last_area: "gztx" } }
      : { headers: { "x-router": "cloudlist.service.kugou.com" } }),
    data: {
      userid: Number(userid),
      token,
      listid: item.listid,
      type: 0,
      list_ver: 0,
      data,
      ...(add ? { slow_upload: 1, scene: "false;null" } : {}),
    },
  });
  if (status !== 1) throw new Error("KG 歌单曲目修改未确认");
  if (version !== getSessionVersion("kugou")) throw new Error("KG 账号已切换");
  if (receipt?.status !== 1 || String(receipt.userid) !== userid || receipt.listid !== item.listid)
    return null;
  const { pre_list_ver, list_ver, count, info } = receipt;
  return {
    pre_list_ver,
    list_ver,
    count,
    info: info?.map(({ fileid, hash, sort, code }) => ({ fileid, hash, sort, code })),
  } satisfies KGTrackChange;
};
