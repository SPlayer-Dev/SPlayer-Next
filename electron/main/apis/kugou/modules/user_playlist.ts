import { normalizePlaylistSong, type RawPlaylistSong } from "./playlist";
import type { KGUserPlaylistTracks, KGUserPlaylistPage } from "@shared/types/platform/kugou";
import { getSessionVersion } from "@main/services/platformSessions";
import { getKugouSession, requireKugouSession } from "../core/credentials";
import { kgGatewayRequest } from "../core/request";
import type { KGModule, KGParams } from "../core/types";

/**
 * 仅读取当前 KG 会话的个人歌单，不接受外部指定的账号或凭据
 * @param params - 页码和每页条数
 * @returns 平台歌单摘要，排除与展示无关的账号字段
 */
export const userPlaylist = async ({ page, pagesize }: KGParams): Promise<KGUserPlaylistPage> => {
  if (
    !Number.isSafeInteger(page) ||
    Number(page) < 1 ||
    !Number.isSafeInteger(pagesize) ||
    Number(pagesize) < 1 ||
    Number(pagesize) > 30
  )
    throw new Error("KG 歌单分页参数无效");
  const { userid, token } = getKugouSession();
  if (!userid || !token) throw new Error("未登录 KG 账号");
  const version = getSessionVersion("kugou");
  const response = await kgGatewayRequest<{
    /** 请求状态 */
    status: number;
    /** 当前页数据 */
    data: {
      /** 当前账号 */
      userid: number;
      /** 用户歌单总版本 */
      total_ver: number;
      /** 最后一页刚好满页时，下一页返回 null */
      info: KGUserPlaylistPage["info"] | null;
    };
  }>("/v7/get_all_list", {
    method: "POST",
    params: { plat: 1 },
    headers: { "x-router": "cloudlist.service.kugou.com" },
    data: { userid: Number(userid), token, total_ver: 979, type: 2, page, pagesize },
  });
  if (version !== getSessionVersion("kugou")) throw new Error("KG 账号已切换");
  const { status, data } = response;
  if (
    status !== 1 ||
    String(data?.userid) !== userid ||
    (data.info !== null && !Array.isArray(data.info))
  )
    throw new Error("KG 个人歌单响应无效");
  return {
    userid: data.userid,
    total_ver: data.total_ver,
    info: (data.info ?? []).map((item) => ({
      global_collection_id: item.global_collection_id,
      listid: item.listid,
      list_ver: item.list_ver,
      source: item.source,
      type: item.type,
      list_create_gid: item.list_create_gid,
      list_create_listid: item.list_create_listid,
      is_edit: item.is_edit,
      tags: item.tags,
      authors: Array.isArray(item.authors)
        ? item.authors.map(({ author_name, name }) => ({ author_name, name }))
        : undefined,
      sort: item.sort,
      list_create_username: item.list_create_username,
      intro: item.intro,
      list_create_userid: item.list_create_userid,
      is_def: item.is_def,
      is_del: item.is_del,
      name: item.name,
      pic: item.pic,
      count: item.count,
    })),
  };
};

/** KG 私人歌单响应保留账号和歌单编号，用于校验请求归属 */
interface TrackPage {
  /** 接口状态 */
  status: number;
  /** 歌单内曲目 */
  data: {
    /** 当前账号 */
    userid: number;
    /** 账号下的歌单编号 */
    listid: number;
    /** 当前页码 */
    page: number;
    /** 服务端总数 */
    count: number;
    /** 列表版本 */
    list_ver: number;
    /** 空歌单返回 null */
    info: Array<
      RawPlaylistSong & {
        /** 歌单内曲目编号 */
        fileid: number;
        /** 用户自定义位置 */
        sort: number;
        /** 收藏时间 */
        collecttime: number;
      }
    > | null;
  };
}

/**
 * 通过账号范围内的编号读取 KG 个人歌单，避免公开详情缺失私人曲目
 * @param params - 预期账号、歌单编号和页码
 * @returns 当前页的 KG 曲目及排序字段
 */
export const userPlaylistTracks: KGModule = async ({ userId, listid, page }) => {
  if (
    !Number.isSafeInteger(listid) ||
    Number(listid) < 1 ||
    !Number.isSafeInteger(page) ||
    Number(page) < 1
  )
    throw new Error("KG 个人歌单参数无效");
  const { userid, token } = requireKugouSession(userId);
  const version = getSessionVersion("kugou");
  const { status, data } = await kgGatewayRequest<TrackPage>("/v4/get_list_all_file_v3", {
    method: "POST",
    headers: { "x-router": "cloudlist.service.kugou.com" },
    data: {
      listid,
      userid,
      type: 0,
      page,
      pagesize: 300,
      area_code: 1,
      allplatform: 1,
      show_cover: 1,
      token,
    },
  });
  if (version !== getSessionVersion("kugou")) throw new Error("KG 账号已切换");
  if (
    status !== 1 ||
    String(data?.userid) !== userid ||
    data.listid !== listid ||
    data.page !== page ||
    !Number.isSafeInteger(data.count) ||
    data.count < 0 ||
    (!Array.isArray(data.info) && !(data.info === null && data.count === 0))
  )
    throw new Error("KG 个人歌单曲目响应无效");
  // 入库文件的大小无法代表最高可用音质，保留文件哈希供播放查询
  return {
    count: data.count,
    list_ver: data.list_ver,
    info: (data.info ?? []).map((raw) => ({
      song: normalizePlaylistSong({
        ...raw,
        name: raw.name?.replace(/[.](?:mp3|flac|ogg|m4a|wav|ape|aac)$/i, ""),
        size: undefined,
      }),
      fileid: raw.fileid,
      sort: raw.sort,
      collecttime: raw.collecttime,
    })),
  } satisfies KGUserPlaylistTracks;
};
