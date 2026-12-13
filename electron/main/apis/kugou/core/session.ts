import { createCipheriv, createDecipheriv, randomBytes, randomUUID } from "node:crypto";
import { getSessionCookies, saveSessionCookies } from "@main/database/sessions";
import { isKugouConceptMode } from "./config";
import { cryptoMd5, rsaEncryptKugou } from "./crypto";
import { kgGatewayRequest, KugouGatewayError } from "./request";

const KUGOU_REFRESH_INTERVAL_MS = 24 * 60 * 60 * 1000;

const STANDARD_TOKEN_KEY = "90b8382a1bb4ccdcf063102053fd75b8";
const CONCEPT_TOKEN_KEY = "c24f74ca2820225badc01946dba4fdf7";
const CONCEPT_T1_KEY = "5e4ef500e9597fe004bd09a46d8add98";
const CONCEPT_T2_KEY = "fd14b35e3f81af3817a20ae7adae7020";

interface RenewedCredentials {
  token?: string;
  t1?: string;
  vip_token?: string;
  vip_type?: number | string;
}

let pendingRefresh: {
  token: string;
  userId: string;
  loginAt: string | undefined;
  concept: boolean;
  result: Promise<boolean | undefined>;
} | null = null;

/**
 * 保存新登录的会话，并保留本机设备标识
 * @param credentials - 扫码或手动登录得到的凭据
 */
export const saveKugouLogin = (credentials: Record<string, string>): void => {
  const { guid, dfid } = getSessionCookies("kugou");
  const now = String(Date.now());
  saveSessionCookies("kugou", {
    ...(guid ? { guid } : {}),
    ...(dfid ? { dfid } : {}),
    ...credentials,
    edition: isKugouConceptMode() ? "concept" : "standard",
    loginAt: now,
    tokenRefreshAt: now,
  });
};

/**
 * 判断异步请求发出时的 KG 登录在当前版本下是否仍然有效
 * @param session - 请求发出前读取的会话
 * @param concept - 请求发出时是否使用概念版
 * @param current - 准备读取或更新的最新会话
 * @returns 当前版本和账号是否仍对应同一次登录
 */
export const isSameKugouLogin = (
  session: Record<string, string>,
  concept: boolean,
  current: Record<string, string>,
): boolean =>
  Boolean(current.token) &&
  concept === isKugouConceptMode() &&
  (!session.edition || session.edition === (concept ? "concept" : "standard")) &&
  current.userid === session.userid &&
  current.loginAt === session.loginAt;

/**
 * 加密续期请求中的 KG 协议字段
 * @param text - 要加密的文本
 * @param key - 上游协议指定的 AES 密钥
 * @returns 十六进制密文
 */
const encryptRefreshField = (text: string, key: string): string => {
  const cipher = createCipheriv("aes-256-cbc", key, key.slice(-16));
  return Buffer.concat([cipher.update(text), cipher.final()]).toString("hex");
};

/**
 * 解开续期响应中的会话字段
 * @param encrypted - 上游返回的十六进制密文
 * @param key - 当前续期请求的临时 AES 密钥
 * @returns 解出的 Token 或凭据对象
 */
const decryptRefreshCredentials = (encrypted: string, key: string): RenewedCredentials => {
  const decipher = createDecipheriv("aes-256-cbc", key, key.slice(-16));
  const plain = Buffer.concat([decipher.update(Buffer.from(encrypted, "hex")), decipher.final()])
    .toString("utf8")
    .trim();
  return plain.startsWith("{") ? (JSON.parse(plain) as RenewedCredentials) : { token: plain };
};

/**
 * 请求 KG 续期网关并在同一登录仍有效时保存新凭据
 * @param session - 本次续期使用的会话
 * @param concept - 是否使用概念版协议
 * @returns 是否收到并保存了有效的续期响应
 */
const renewSession = async (
  session: Record<string, string>,
  concept: boolean,
): Promise<boolean> => {
  const now = Date.now();
  const tempKey = randomBytes(8).toString("hex");
  const aesKey = cryptoMd5(tempKey);
  const guid = concept ? session.guid || randomUUID() : session.guid;
  const dev = concept ? cryptoMd5(guid).slice(0, 10).toUpperCase() : "";
  const response = await kgGatewayRequest<{
    status?: number | string;
    data?: RenewedCredentials & { secu_params?: string };
  }>("/v5/login_by_token", {
    method: "POST",
    headers: { "x-router": "login.user.kugou.com" },
    data: {
      dfid: session.dfid || "-",
      p3: encryptRefreshField(
        JSON.stringify({ clienttime: Math.floor(now / 1000), token: session.token }),
        concept ? CONCEPT_TOKEN_KEY : STANDARD_TOKEN_KEY,
      ),
      plat: 1,
      t1: concept ? encryptRefreshField(`${session.t1 || ""}|${now}`, CONCEPT_T1_KEY) : 0,
      t2: concept
        ? encryptRefreshField(
            `${guid}|0f607264fc6318a92b9e13c65db7cd3c|02:00:00:00:00:00|${dev}|${now}`,
            CONCEPT_T2_KEY,
          )
        : 0,
      t3: "MCwwLDAsMCwwLDAsMCwwLDA=",
      pk: rsaEncryptKugou({ clienttime_ms: now, key: tempKey }),
      params: encryptRefreshField("{}", aesKey),
      userid: session.userid,
      clienttime_ms: now,
      ...(concept ? { dev } : {}),
    },
  });
  if (Number(response.status) !== 1) throw new Error("KG 续期响应异常");
  const data = response.data ?? {};
  const secret = data.secu_params ? decryptRefreshCredentials(data.secu_params, aesKey) : {};
  const latest = getSessionCookies("kugou");
  if (!isSameKugouLogin(session, concept, latest) || latest.token !== session.token) return false;
  const vipType = secret.vip_type ?? data.vip_type;
  const vipToken = secret.vip_token ?? data.vip_token;
  saveSessionCookies("kugou", {
    ...latest,
    ...(guid && !latest.guid ? { guid } : {}),
    token: secret.token || data.token || latest.token,
    t1: secret.t1 || data.t1 || latest.t1 || "",
    edition: concept ? "concept" : "standard",
    ...(vipToken !== undefined ? { vip_token: vipToken } : {}),
    ...(vipType !== undefined ? { vip_type: String(vipType) } : {}),
    tokenRefreshAt: String(Date.now()),
  });
  return true;
};

/**
 * 合并同一登录的并发续期请求，并在退出或切换账号后丢弃旧请求
 * @param session - 触发续期的原会话
 * @param concept - 是否使用概念版协议
 * @param onlyIfStale - 主动续期是否受 24 小时间隔限制
 * @returns 是否续期成功，网络或响应异常时返回 undefined
 */
export const refreshKugouSession = (
  session: Record<string, string>,
  concept: boolean,
  onlyIfStale = false,
): Promise<boolean | undefined> => {
  const latest = getSessionCookies("kugou");
  if (!session.token || !session.userid || !isSameKugouLogin(session, concept, latest)) {
    return Promise.resolve(false);
  }
  if (latest.token !== session.token) return Promise.resolve(true);
  if (
    pendingRefresh?.token === session.token &&
    pendingRefresh.userId === session.userid &&
    pendingRefresh.loginAt === session.loginAt &&
    pendingRefresh.concept === concept
  ) {
    return pendingRefresh.result;
  }
  const now = Date.now();
  if (onlyIfStale && now - Number(latest.tokenRefreshAt || 0) < KUGOU_REFRESH_INTERVAL_MS) {
    return Promise.resolve(false);
  }
  // 记录尝试时间，避免上游暂不可用时每次切歌都等待续期
  saveSessionCookies("kugou", { ...latest, tokenRefreshAt: String(now) });
  const result = renewSession(latest, concept)
    .catch((error: unknown) =>
      error instanceof KugouGatewayError && error.sessionExpired ? false : undefined,
    )
    .finally(() => {
      if (pendingRefresh?.result === result) pendingRefresh = null;
    });
  pendingRefresh = {
    token: session.token,
    userId: session.userid,
    loginAt: session.loginAt,
    concept,
    result,
  };
  return result;
};
