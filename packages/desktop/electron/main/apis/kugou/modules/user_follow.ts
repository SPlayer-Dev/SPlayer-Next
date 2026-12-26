import { randomBytes, createCipheriv } from "node:crypto";
import type { KGFollowItem } from "@shared/types/platform/kugou";
import { requireKugouSession } from "../core/credentials";
import { cryptoMd5, rsaEncryptKugou, rsaEncryptKugouPkcs1 } from "../core/crypto";
import { kgGatewayRequest } from "../core/request";
import type { KGModule } from "../core/types";

/** 读取 KG 关注列表，仅返回适配器需要的公开资料 */
export const userFollow: KGModule = async ({ userId }) => {
  const { userid, token } = requireKugouSession(userId);
  const clienttime = Math.floor(Date.now() / 1000);
  const { status, data } = await kgGatewayRequest<{
    /** 业务结果 */
    status: number;
    /** 关注列表，未关注任何人时 lists 为空 */
    data: { /** 总数量 */ total: number; /** 关注的用户及歌手 */ lists: KGFollowItem[] | null };
  }>("/v4/follow_list", {
    method: "POST",
    params: { plat: 1, clienttime },
    headers: { "x-router": "relationuser.kugou.com" },
    data: {
      userid,
      type: 0,
      id_type: 0,
      merge: 2,
      need_iden_type: 1,
      ext_params: "k_pic,jumptype,singerid,score",
      p: rsaEncryptKugou({ clienttime, token }).toUpperCase(),
    },
  });
  if (status === 1 && data?.total === 0) return [];
  if (status !== 1 || !Array.isArray(data?.lists)) throw new Error("KG 关注列表响应无效");
  return data.lists.map(({ source, singerid, nickname, pic }) => ({
    source,
    singerid,
    nickname,
    pic,
  }));
};

/**
 * 按明确的目标状态关注或取消关注 KG 歌手
 * @param params - 当前账号、歌手编号和关注状态
 */
export const userFollowArtist: KGModule = async ({ userId, singerid, follow }) => {
  const { userid, token } = requireKugouSession(userId);
  if (!Number.isSafeInteger(singerid) || Number(singerid) <= 0 || typeof follow !== "boolean")
    throw new Error("KG 歌手参数无效");
  const clienttime = Math.floor(Date.now() / 1000);
  const key = randomBytes(8).toString("hex");
  const digest = cryptoMd5(key);
  const cipher = createCipheriv("aes-256-cbc", digest, digest.slice(16));
  const params = Buffer.concat([
    cipher.update(JSON.stringify({ singerid, token })),
    cipher.final(),
  ]).toString("hex");
  const { status } = await kgGatewayRequest(
    follow ? "/followservice/v3/follow_singer" : "/followservice/v3/unfollow_singer",
    {
      method: "POST",
      params: { clienttime },
      data: {
        plat: 0,
        userid: Number(userid),
        singerid,
        source: 7,
        p: rsaEncryptKugouPkcs1({ clienttime, key }),
        params,
      },
    },
  );
  if (status !== 1) throw new Error("KG 歌手关注操作未确认");
  return { status };
};
