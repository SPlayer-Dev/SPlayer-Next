import type { PlatformProfile } from "@shared/types/platform";
import { getKgAppid, getKgClientver, isKugouConceptMode } from "../core/config";
import { getDeviceMid, signatureWebParams } from "../core/crypto";
import { saveKugouLogin } from "../core/credentials";
import type { KGParams } from "../core/types";

const BASE_URL = "https://login-user.kugou.com";
const SRC_APPID = 2919;
const QR_LIFETIME_MS = 3 * 60 * 1000;

interface QrData {
  status?: number | string;
  qrcode?: string;
  token?: string;
  userid?: string | number;
  vip_token?: string;
  vip_type?: number | string;
  t1?: string;
  username?: string;
  nickname?: string;
  nick_name?: string;
  user_name?: string;
  userpic?: string;
  user_pic?: string;
  avatar?: string;
  avatar_url?: string;
  pic?: string;
  user_img?: string;
}

interface QrResponse extends QrData {
  error_code?: number | string;
  errcode?: number | string;
  data?: QrData;
}

interface QrCheckResult {
  code: 200;
  status: 0 | 1 | 2 | 4;
  nickname?: string;
  avatarUrl?: string;
}

interface QrAttempt {
  key: string;
  concept: boolean;
  controller: AbortController;
  expiresAt: number;
  qrcode?: string;
  check?: Promise<QrCheckResult>;
  credentials?: Record<string, string>;
}

let activeAttempt: QrAttempt | undefined;
const expired: QrCheckResult = { code: 200, status: 0 };

/**
 * 作废指定扫码请求，切换账号或版本时可直接作废当前请求
 * @param key - 扫码请求标识，省略时作废当前请求
 */
export const cancelKugouQrLogin = (key?: string): void => {
  const attempt = activeAttempt;
  if (!attempt || (key !== undefined && attempt.key !== key)) return;
  activeAttempt = undefined;
  attempt.controller.abort();
};

/**
 * 发送与当前扫码请求绑定的 KG 请求
 * @param path - 登录接口路径
 * @param input - 登录接口参数
 * @param attempt - 发起本次请求的扫码状态
 * @returns 上游扫码响应
 */
const request = async (
  path: string,
  input: Record<string, unknown>,
  attempt: QrAttempt,
): Promise<QrResponse> => {
  const params: Record<string, unknown> = {
    dfid: "-",
    mid: getDeviceMid(),
    uuid: "-",
    appid: 1001,
    clientver: getKgClientver(),
    clienttime: Math.floor(Date.now() / 1000),
    ...input,
  };
  params.signature = signatureWebParams(params);
  const query = new URLSearchParams(
    Object.entries(params).map(([key, value]) => [key, String(value)]),
  );
  const response = await fetch(`${BASE_URL}${path}?${query}`, {
    signal: AbortSignal.any([attempt.controller.signal, AbortSignal.timeout(8000)]),
  });
  if (!response.ok) throw new Error(`KG login HTTP ${response.status}`);
  const body: QrResponse = await response.json();
  const code = Number(body?.error_code ?? body?.errcode ?? 0);
  if (code !== 0 || Number(body?.status) === 0) {
    throw new Error(`KG QR request failed: code=${code}`);
  }
  return body;
};

/**
 * 获取仍有效的扫码请求，并清理已过期或版本不一致的请求
 * @param key - 扫码请求标识
 * @returns 可继续轮询或保存的扫码请求
 */
const getActiveAttempt = (key: unknown): QrAttempt | undefined => {
  const attempt = activeAttempt;
  if (!attempt || attempt.key !== key) return;
  if (attempt.concept !== isKugouConceptMode() || Date.now() >= attempt.expiresAt) {
    cancelKugouQrLogin(attempt.key);
    return;
  }
  return attempt;
};

/**
 * 创建与当前 KG 版本绑定的二维码
 * @param params - 渲染端生成的扫码请求标识
 * @returns 用于显示二维码的地址及扫码请求标识
 */
export const loginQrKey = async ({ key }: KGParams) => {
  if (typeof key !== "string" || !key) throw new Error("KG QR request key missing");
  cancelKugouQrLogin();
  const attempt: QrAttempt = {
    key,
    concept: isKugouConceptMode(),
    controller: new AbortController(),
    expiresAt: Date.now() + QR_LIFETIME_MS,
  };
  activeAttempt = attempt;
  try {
    const body = await request(
      "/v2/qrcode",
      {
        type: 1,
        plat: 4,
        qrcode_txt: `https://h5.kugou.com/apps/loginQRCode/html/index.html?appid=${getKgAppid()}&`,
        srcappid: SRC_APPID,
      },
      attempt,
    );
    const qrcode = body?.data?.qrcode;
    if (getActiveAttempt(key) !== attempt || !qrcode) throw new Error("KG QR key unavailable");
    attempt.qrcode = qrcode;
    return {
      code: 200,
      key,
      content: `https://h5.kugou.com/apps/loginQRCode/html/index.html?qrcode=${qrcode}`,
    };
  } catch (error) {
    if (activeAttempt === attempt) cancelKugouQrLogin(key);
    throw error;
  }
};

/**
 * 检查扫码状态，确认后只暂存完整凭据，等待当前弹窗接受结果
 * @param attempt - 当前扫码请求
 * @returns 扫码状态及可展示的账号信息
 */
const checkQr = async (attempt: QrAttempt): Promise<QrCheckResult> => {
  const body = await request(
    "/v2/get_userinfo_qrcode",
    { plat: 4, appid: getKgAppid(), srcappid: SRC_APPID, qrcode: attempt.qrcode },
    attempt,
  );
  if (getActiveAttempt(attempt.key) !== attempt) return expired;
  const data = body?.data;
  const status = Number(data?.status ?? NaN);
  if (status === 0) {
    cancelKugouQrLogin(attempt.key);
    return expired;
  }
  if (!data || (status !== 1 && status !== 2 && status !== 4)) {
    throw new Error("KG QR status unavailable");
  }

  const nickname = data.username ?? data.nickname ?? data.nick_name ?? data.user_name;
  const avatar =
    data.userpic ?? data.user_pic ?? data.avatar ?? data.avatar_url ?? data.pic ?? data.user_img;
  const avatarUrl =
    typeof avatar === "string" ? avatar.replace(/^http:\/\//, "https://") : undefined;
  if (status === 4) {
    const token = data.token || body.token;
    const userid = String(data.userid || body.userid || "");
    if (typeof token !== "string" || !token.trim() || !/^[1-9]\d*$/.test(userid)) {
      throw new Error("KG QR credentials missing");
    }
    attempt.credentials = {
      token,
      userid,
      t1: String(data.t1 ?? body.t1 ?? ""),
      vip_token: String(data.vip_token ?? body.vip_token ?? ""),
      vip_type: String(data.vip_type ?? body.vip_type ?? 0),
      nickname: nickname || `KG ${userid}`,
      avatar: avatarUrl ?? "",
    };
  }
  return { code: 200, status, nickname, avatarUrl };
};

/**
 * 合并同一二维码正在执行的轮询，确认后复用已取得的结果
 * @param params - 扫码请求标识
 * @returns 扫码状态
 */
export const loginQrCheck = async ({ key }: KGParams): Promise<QrCheckResult> => {
  const attempt = getActiveAttempt(key);
  if (!attempt?.qrcode) return expired;
  attempt.check ??= checkQr(attempt).finally(() => {
    if (!attempt.credentials) attempt.check = undefined;
  });
  return await attempt.check;
};

/**
 * 保存当前弹窗接受的扫码凭据，并返回基础资料供账号卡先显示
 * @param params - 扫码请求标识
 * @returns 已登录账号的基础资料
 */
export const loginQrCommit = async ({ key }: KGParams): Promise<PlatformProfile> => {
  const attempt = getActiveAttempt(key);
  const credentials = attempt?.credentials;
  if (!credentials) throw new Error("KG QR login is no longer active");
  saveKugouLogin(credentials);
  cancelKugouQrLogin(attempt.key);
  const vipLevel = Number(credentials.vip_type || 0);
  return {
    userId: credentials.userid,
    nickname: credentials.nickname,
    avatarUrl: credentials.avatar,
    isVip: vipLevel > 0,
    vipLevel,
  };
};

/**
 * 取消指定弹窗发起的扫码请求
 * @param params - 扫码请求标识
 */
export const loginQrCancel = async ({ key }: KGParams): Promise<void> => {
  if (typeof key === "string") cancelKugouQrLogin(key);
};
