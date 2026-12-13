import { getSessionVersion } from "@main/services/platformSessions";
import { requireKugouSession } from "../core/credentials";
import { encryptKugouDeviceData, rsaEncryptKugouPkcs1, signParamsKey } from "../core/crypto";
import { kgGatewayRequest } from "../core/request";
import type { KGModule, KGParams } from "../core/types";
import { userPlaylist } from "./user_playlist";

/**
 * 仅允许添加收藏，创建歌单使用不同的参数和权限
 * @param params - 账号及原始资源的来源字段
 */
export const userPlaylistAdd: KGModule = async ({
  userId,
  name,
  source,
  list_create_gid,
  list_create_listid,
  list_create_userid,
}) => {
  const { userid, token } = requireKugouSession(userId);
  if (
    (source !== 1 && source !== 2) ||
    typeof name !== "string" ||
    !name.trim() ||
    !Number.isSafeInteger(list_create_userid) ||
    Number(list_create_userid) <= 0 ||
    !Number.isSafeInteger(list_create_listid) ||
    Number(list_create_listid) <= 0 ||
    (source === 1 &&
      (typeof list_create_gid !== "string" ||
        !list_create_gid ||
        String(list_create_userid) === userid))
  )
    throw new Error("KG 收藏来源无效");
  const { status } = await kgGatewayRequest("/cloudlist.service/v5/add_list", {
    method: "POST",
    data: {
      userid: Number(userid),
      token,
      total_ver: 0,
      name,
      type: 1,
      source,
      is_pri: 0,
      list_create_userid,
      list_create_listid,
      list_create_gid: source === 1 ? list_create_gid : "",
      from_shupinmv: 0,
    },
  });
  if (status !== 1) throw new Error("KG 收藏未确认");
  return { status };
};

/**
 * 在写入前重新核实账号和目标，避免将过期的收藏编号用于自建歌单
 * @param userId - 发起操作的账号
 * @param listid - 当前账号下的记录编号
 */
const findEntry = async (userId: unknown, listid: unknown) => {
  requireKugouSession(userId);
  if (!Number.isSafeInteger(listid) || Number(listid) < 1) throw new Error("KG 歌单编号无效");
  const version = getSessionVersion("kugou");
  const seen = new Set<number>();
  for (let page = 1; ; page++) {
    const { info, total_ver } = await userPlaylist({ page, pagesize: 30 });
    if (version !== getSessionVersion("kugou")) throw new Error("KG 账号已切换");
    const item = info.find((entry) => entry.listid === listid && !entry.is_del);
    if (item) return { item, total_ver, version };
    const size = seen.size;
    for (const row of info) seen.add(row.listid);
    if (info.length < 30 || seen.size === size) throw new Error("KG 歌单已变化，请刷新");
  }
};

/**
 * 发送 KG 云歌单加密请求，修改使用二进制密文，撤销收藏使用网关签名与 Base64
 * @param userId - 当前登录账号
 * @param version - 读取目标时的会话版本
 * @param path - 受支持的云歌单接口
 * @param payload - 已校验的业务字段
 */
const writeList = async (
  userId: unknown,
  version: number,
  path: "/v1/modify_list" | "/v2/delete_list",
  payload: Record<string, unknown>,
) => {
  if (version !== getSessionVersion("kugou")) throw new Error("KG 账号已切换");
  const { userid, token } = requireKugouSession(userId);
  const { key, content } = encryptKugouDeviceData(payload);
  const clienttime = Math.floor(Date.now() / 1000);
  const edit = path === "/v1/modify_list";
  const { status } = await kgGatewayRequest(path, {
    method: "POST",
    params: {
      clienttime,
      key: signParamsKey(clienttime),
      p: rsaEncryptKugouPkcs1({ aes: key, uid: Number(userid), token }).toUpperCase(),
      ...(edit
        ? { userid: undefined, token: undefined, uuid: undefined }
        : { last_time: clienttime, last_area: "gztx" }),
    },
    headers: {
      "x-router": "cloudlist.service.kugou.com",
      "Content-Type": "application/json;charset=utf-8",
    },
    data: edit ? Buffer.from(content, "base64") : content,
    notSignature: edit,
    responseKey: key,
  });
  if (status !== 1) throw new Error("KG 歌单操作未确认");
  return { status };
};

/** 仅允许撤销匹配原资源的收藏记录，禁止删除自建和系统歌单 */
export const userPlaylistCancel: KGModule = async ({ userId, listid, source, id }) => {
  const { item, version } = await findEntry(userId, listid);
  const matches =
    source === 2
      ? item.source === 2 && String(item.list_create_listid) === id
      : source === 1 &&
        (item.source === 1 || item.source === 3) &&
        (item.list_create_gid || item.global_collection_id) === id;
  if (item.type !== 1 || item.is_def || !matches || !id) throw new Error("KG 收藏记录不匹配");
  return writeList(userId, version, "/v2/delete_list", { listid, type: 1, total_ver: 0 });
};

/** 修改可编辑的自建歌单，保留原有排序、标签和封面 */
export const userPlaylistUpdate: KGModule = async ({ userId, id, listid, name, intro }) => {
  if (typeof name !== "string" || !name.trim() || typeof intro !== "string")
    throw new Error("KG 歌单资料无效");
  const { item, total_ver, version } = await findEntry(userId, listid);
  if (
    item.type !== 0 ||
    item.source === 2 ||
    item.is_def ||
    item.is_edit === 0 ||
    item.global_collection_id !== id ||
    String(item.list_create_userid) !== userId
  )
    throw new Error("KG 歌单不可编辑");
  return writeList(userId, version, "/v1/modify_list", {
    listid,
    total_ver,
    type: 0,
    name,
    intro,
    sort: item.sort,
    tags: item.tags ?? "",
  });
};

/** 创建当前账号的普通歌单，返回账号内编号供回读定位 */
export const userPlaylistCreate: KGModule = async ({ userId, name, privateList }) => {
  const { userid, token } = requireKugouSession(userId);
  if (typeof name !== "string" || !name.trim() || typeof privateList !== "boolean")
    throw new Error("KG 新建歌单参数无效");
  const { status, data } = await kgGatewayRequest<{
    /** 请求结果 */
    status: number;
    /** 创建的歌单 */
    data: { /** 新建记录 */ info: { /** 账号内编号 */ listid: number } };
  }>("/cloudlist.service/v5/add_list", {
    method: "POST",
    params: { last_time: Math.floor(Date.now() / 1000), last_area: "gztx" },
    data: {
      userid: Number(userid),
      token,
      total_ver: 0,
      name,
      type: 0,
      source: 0,
      is_pri: Number(privateList),
      list_create_userid: Number(userid),
      list_create_gid: "",
      from_shupinmv: 0,
    },
  });
  if (status !== 1 || !data?.info?.listid) throw new Error("KG 新建歌单未确认");
  return { listid: data.info.listid };
};

/** 写入前核对自建歌单归属和版本，红心歌单只允许修改曲目 */
export const writableEntry = async (params: KGParams, allowLiked: boolean) => {
  const entry = await findEntry(params.userId, params.listid);
  const { item } = entry;
  if (
    item.type !== 0 ||
    item.source === 2 ||
    (item.is_def && !(allowLiked && item.is_def === 2)) ||
    item.is_edit === 0 ||
    !params.id ||
    item.global_collection_id !== params.id ||
    String(item.list_create_userid) !== params.userId ||
    item.list_ver !== params.revision
  )
    throw new Error("KG 歌单已变化或不可编辑");
  return entry;
};

/** 只删除用户明确选择的可编辑自建歌单 */
export const userPlaylistDelete: KGModule = async (params) => {
  const { version, item, total_ver } = await writableEntry(params, false);
  return writeList(params.userId, version, "/v2/delete_list", {
    listid: item.listid,
    type: 0,
    total_ver,
  });
};
