import { createHash } from "node:crypto";
import { getSessionVersion } from "@main/services/platformSessions";
import { KG_CLOUD_PAGE_SIZE, type KGCloudPage } from "@shared/types/platform/kugou";
import { getCoverUrls } from "@shared/utils/platform/kugou";
import { getKugouSession, requireKugouSession } from "../core/credentials";
import {
  cryptoMd5,
  encryptKugouDeviceData,
  rsaEncryptKugouPkcs1,
  signParamsKey,
} from "../core/crypto";
import { kgGatewayRequest } from "../core/request";
import type { KGParams } from "../core/types";

interface CloudRow {
  kv_id: number | string;
  name: string;
  hash: string;
  audio_id?: number;
  album_audio_id?: number;
  author_name?: string;
  authors?: { author_id: number; author_name: string }[];
  album_info?: { album_id: number; album_name: string; sizable_cover?: string };
  timelen?: number;
  size?: number;
  add_time?: number;
}

interface CloudList {
  status: number;
  data?: {
    list: CloudRow[] | string | null;
    list_count: number;
    used_size: number;
    max_size: number;
  };
}

/**
 * 读取本人云盘，账号凭据仅放在 KG 的加密请求中
 * @param userId - 请求所属账号
 * @param page - 从 1 开始的文件页码
 * @returns 仅供主进程使用的原文件资料及账号范围内的稳定标识
 */
const readPage = async (userId: unknown, page: unknown) => {
  if (typeof page !== "number" || !Number.isSafeInteger(page) || page < 1)
    throw new Error("KG 云盘页码无效");
  const { userid, token } = requireKugouSession(userId);
  const version = getSessionVersion("kugou");
  const { key, content } = encryptKugouDeviceData({
    page,
    pagesize: KG_CLOUD_PAGE_SIZE,
    getkmr: 1,
  });
  const clienttime = Math.floor(Date.now() / 1000);
  const { status, data } = await kgGatewayRequest<CloudList>("/v1/get_list", {
    baseURL: "https://mcloudservice.kugou.com",
    method: "POST",
    anonymous: true,
    notSignature: true,
    responseKey: key,
    params: {
      clienttime,
      key: signParamsKey(clienttime),
      p: rsaEncryptKugouPkcs1({ aes: key, uid: userid, token }).toUpperCase(),
      dfid: undefined,
      uuid: undefined,
    },
    data: Buffer.from(content, "base64"),
  });
  if (version !== getSessionVersion("kugou")) throw new Error("KG 账号已切换");
  if (status !== 1 || !data) throw new Error("KG 云盘读取失败");
  const count = Number(data.list_count);
  const size = Number(data.used_size);
  const maxSize = Number(data.max_size);
  let list = data.list;
  if (!count && (list === "" || list === null)) list = [];
  if (typeof list === "string") list = JSON.parse(list);
  const offset = (page - 1) * KG_CLOUD_PAGE_SIZE;
  if (
    ![count, size, maxSize].every((n) => Number.isSafeInteger(n) && n >= 0) ||
    !Array.isArray(list) ||
    list.length !== Math.min(KG_CLOUD_PAGE_SIZE, count - offset)
  )
    throw new Error("KG 云盘分页数据不完整");
  const rows = list.map((file) => {
    if (!file?.name || !file.kv_id || !/^[a-f0-9]{32}$/i.test(file.hash))
      throw new Error("KG 云盘文件信息不完整");
    const hash = file.hash.toLowerCase();
    const id =
      "cloud:" +
      createHash("sha256")
        .update(JSON.stringify([userid, String(file.kv_id), hash]))
        .digest("hex");
    return { file, hash, id };
  });
  return { rows, page, count, size, maxSize, version };
};

/**
 * 将 KG 上传文件转换为曲目，保留原文件身份，避免将曲库匹配编号用作播放标识
 * @param params - 当前账号和页码
 * @returns 当前页与云盘容量
 */
export const user_cloud = async ({ userId, page }: KGParams): Promise<KGCloudPage> => {
  const result = await readPage(userId, page);
  const { rows, count, size, maxSize } = result;
  const next = result.page * KG_CLOUD_PAGE_SIZE;
  return {
    count,
    size,
    maxSize,
    nextOffset: next < count ? next : undefined,
    tracks: rows.map(({ file, id }) => {
      const name = file.name
        .split(/[\\/]/)
        .pop()!
        .replace(/\.[a-z0-9]{2,5}$/i, "");
      const split = name.indexOf(" - ");
      const artist = file.author_name || (split > 0 ? name.slice(0, split) : "");
      const album = file.album_info;
      return {
        id,
        source: "kugou",
        cloud: true,
        cloudPage: result.page,
        title: split > 0 ? name.slice(split + 3) : name,
        artists: file.authors?.length
          ? file.authors.map((a) => ({
              id: a.author_id > 0 ? String(a.author_id) : undefined,
              name: a.author_name,
            }))
          : artist
            ? [{ name: artist }]
            : [],
        album: album?.album_name
          ? { id: album.album_id > 0 ? String(album.album_id) : undefined, name: album.album_name }
          : undefined,
        ...getCoverUrls(album?.sizable_cover),
        duration: Number(file.timelen) || 0,
        fileSize: Number(file.size) || undefined,
        ctime: file.add_time ? file.add_time * 1000 : undefined,
      };
    }),
  };
};

/**
 * 只为当前账号仍持有的原文件取址，忽略渲染进程提供的文件名或哈希
 * @param params - 账号范围内的文件标识和上次读取的页码
 * @returns KG 云盘播放地址
 */
export const user_cloud_url = async ({ id, page }: KGParams) => {
  if (typeof id !== "string" || !/^cloud:[a-f0-9]{64}$/.test(id))
    throw new Error("KG 云盘文件标识无效");
  const { userid } = getKugouSession();
  const { rows, version } = await readPage(userid, page);
  const row = rows.find((item) => item.id === id);
  if (!row || version !== getSessionVersion("kugou")) throw new Error("KG 云盘已变化，请刷新");
  const { file, hash } = row;
  const pid = 20026;
  const bucket = "musicclound";
  const { status, data } = await kgGatewayRequest<{
    status: number;
    data?: { url?: string; backup_url?: string; hash?: string; fileSize?: number };
  }>("/bsstrackercdngz/v2/query_musicclound_url", {
    params: {
      hash,
      pid,
      bucket,
      name: file.name,
      ssa_flag: "is_fromtrack",
      version: "20102",
      ssl: 1,
      with_res_tag: 0,
      album_audio_id: file.album_audio_id ?? 0,
      audio_id: file.audio_id ?? 0,
      // 取址协议固定使用版本 2，与列表中的文件编号无关
      kv_id: 2,
      key: cryptoMd5(bucket + hash + pid + "ebd1ac3134c880bda6a2194537843caa0162e2e7"),
    },
  });
  if (version !== getSessionVersion("kugou")) throw new Error("KG 账号已切换");
  if (
    status !== 1 ||
    !data ||
    (data.hash && data.hash.toLowerCase() !== hash) ||
    (file.size && data.fileSize && Number(file.size) !== Number(data.fileSize))
  )
    throw new Error("KG 云盘文件不可用");
  for (const value of [data.url, data.backup_url]) {
    if (!value || !URL.canParse(value)) continue;
    const url = new URL(value);
    if (["http:", "https:"].includes(url.protocol) && !url.username && !url.password)
      return { url: url.href };
  }
  throw new Error("KG 云盘播放地址无效");
};
