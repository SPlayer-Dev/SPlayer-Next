/**
 * KG 请求层
 *
 * 提供两种请求方式：
 * - kgRequest: 基础 HTTP GET 请求（用于 mobilecdn、songsearch、lyrics 等公开接口）
 * - kgGatewayRequest: KG 网关鉴权请求（自动注入设备标识、时间戳、签名与网关路由头）
 */

import { KG_GATEWAY_URL, getKgAppid, getKgClientver } from "./config";
import {
  decryptKugouDeviceData,
  cleanKgResponse,
  getDeviceMid,
  signatureAndroidParams,
} from "./crypto";
import { getKugouSession } from "./credentials";

interface FetchOptions {
  headers?: Record<string, string>;
  signal?: AbortSignal;
}

export interface KGRawBody {
  status?: number;
  error_code?: number;
  errcode?: number;
  err_code?: number;
  data?: unknown;
  info?: unknown;
  [key: string]: unknown;
}

export class KugouGatewayError extends Error {
  /**
   * 保留 KG 网关业务错误码，供调用方区分过期会话和单档音质不可用
   * @param code - 上游错误码
   * @param detail - 上游原始业务提示
   */
  constructor(
    readonly code: number,
    readonly detail: string,
  ) {
    super(`KG Gateway API error: code=${code}, msg=${detail}`);
  }

  /** 是否需要续期当前登录 */
  get sessionExpired(): boolean {
    return this.code === 20017 || this.code === 20018;
  }
}

/**
 * 基础 GET 请求
 * @param url - 请求 URL
 * @param options - 请求配置
 * @returns 解析后的 JSON body
 */
export const kgRequest = async <T = unknown>(
  url: string,
  options: FetchOptions = {},
): Promise<T> => {
  const res = await fetch(url, {
    method: "GET",
    headers: options.headers,
    signal: options.signal ?? AbortSignal.timeout(8000),
  });
  if (res.status !== 200) throw new Error(`KG HTTP ${res.status}`);

  const rawText = await res.text();
  const cleaned = cleanKgResponse(rawText);
  const body = JSON.parse(cleaned) as KGRawBody;

  const code = body.error_code ?? body.errcode ?? body.err_code ?? 0;
  if (code !== 0 && code !== 200) throw new Error(`KG API error_code=${code}`);

  return body as T;
};

export interface GatewayRequestOptions {
  /** 公开歌曲等资源无需携带登录凭据 */
  anonymous?: boolean;
  method?: "GET" | "POST";
  baseURL?: string;
  params?: Record<string, unknown>;
  data?: unknown;
  headers?: Record<string, string>;
  notSignature?: boolean;
  /** 云歌单加密响应使用的本次请求密钥 */
  responseKey?: string;
  timeoutMs?: number;
}

/**
 * 发送带 Android 签名的 KG 网关请求，公开资源可按游客身份获取
 * @param path - 网关相对路径（如 /v1/search/album）
 * @param options - 请求配置项
 * @returns 解析后的 JSON body
 */
export const kgGatewayRequest = async <T = KGRawBody>(
  path: string,
  options: GatewayRequestOptions = {},
): Promise<T> => {
  const {
    method = "GET",
    baseURL = KG_GATEWAY_URL,
    params = {},
    data,
    headers = {},
    notSignature = false,
    timeoutMs = 8000,
  } = options;

  const clienttime = Math.floor(Date.now() / 1000);
  const mid = getDeviceMid();
  const session = options.anonymous ? {} : getKugouSession();
  const dfid = session.dfid || "-";
  const uuid = "-";

  const defaultParams: Record<string, unknown> = {
    dfid,
    mid,
    uuid,
    appid: getKgAppid(),
    clientver: getKgClientver(),
    clienttime,
    ...(session.token ? { token: session.token } : {}),
    ...(session.userid ? { userid: session.userid } : {}),
  };

  const mergedParams = { ...defaultParams, ...params };

  const serializedData =
    data !== undefined
      ? typeof data === "string" || Buffer.isBuffer(data)
        ? data
        : JSON.stringify(data)
      : "";

  if (!mergedParams.signature && !notSignature) {
    mergedParams.signature = signatureAndroidParams(mergedParams, serializedData);
  }

  const searchParams = new URLSearchParams();
  for (const [key, value] of Object.entries(mergedParams)) {
    if (value !== undefined && value !== null) {
      searchParams.append(key, typeof value === "object" ? JSON.stringify(value) : String(value));
    }
  }

  const queryStr = searchParams.toString();
  const fullUrl = `${baseURL}${path}${queryStr ? `?${queryStr}` : ""}`;

  const defaultHeaders: Record<string, string> = {
    "User-Agent": "Android15-1070-11083-46-0-DiscoveryDRADProtocol-wifi",
    dfid,
    clienttime: String(mergedParams.clienttime),
    mid,
    "kg-rc": "1",
    "kg-thash": "5d816a0",
    "kg-rec": "1",
    "kg-rf": "B9EDA08A64250DEFFBCADDEE00F8F25F",
  };

  if (method === "POST" && !headers["Content-Type"]) {
    defaultHeaders["Content-Type"] = "application/json";
  }

  const res = await fetch(fullUrl, {
    method,
    headers: { ...defaultHeaders, ...headers },
    body: method === "POST" ? (serializedData as BodyInit) : undefined,
    signal: AbortSignal.timeout(timeoutMs),
  });

  if (!res.ok) throw new Error(`KG Gateway HTTP ${res.status}`);

  let body: KGRawBody;
  if (options.responseKey) {
    const bytes = Buffer.from(await res.arrayBuffer());
    // 网关错误有时直接返回 JSON，业务响应使用请求密钥
    try {
      body = decryptKugouDeviceData(bytes, options.responseKey) as KGRawBody;
    } catch {
      body = JSON.parse(cleanKgResponse(bytes.toString("utf8"))) as KGRawBody;
    }
  } else {
    body = JSON.parse(cleanKgResponse(await res.text())) as KGRawBody;
  }

  const code = Number(body.error_code ?? body.errcode ?? body.err_code ?? 0);
  if (code !== 0 && code !== 200) {
    throw new KugouGatewayError(
      code,
      String(body.msg || body.errmsg || body.error_msg || body.error || "unknown"),
    );
  }

  return body as T;
};
