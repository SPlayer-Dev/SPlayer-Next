/** 注入平台会话、路由业务接口并管理有界响应缓存 */

import {
  clearSessionCookies,
  getSessionCookies,
  isSessionAvailable,
  saveSessionCookies,
} from "@main/services/platformSessions";
import type { NeteasePlaybackLog } from "@shared/types/apis";
import { buildCacheKey, cacheClear, cacheGet, cacheSet } from "./core/cache";
import { cookieToJson } from "./core/cookie";
import { getAnonymousToken, getDeviceId, setAnonymousToken, setDeviceId } from "./core/device";
import { createRequest } from "./core/request";
import type { NeteaseModule } from "./core/types";
import { resetXeapiKey } from "./core/xeapi";
import { resetWebClientSession } from "./core/webClient";
import { modules } from "./modules";
import { neteaseLog } from "@main/utils/logger";
import { createOption, type Query } from "./core/option";
import { DOMAIN } from "./core/config";
import { createQrLogin } from "../shared/qr";

const qrLogin = createQrLogin();
let useSessionIp = false;
let playbackLog: NeteasePlaybackLog = { enabled: false, protocol: "legacy" };

/** 应用当前请求所用的地址策略和播放日志协议 */
export const setNeteaseContext = (sessionIp: boolean, log: NeteasePlaybackLog): void => {
  if (
    typeof sessionIp !== "boolean" ||
    typeof log?.enabled !== "boolean" ||
    (log.protocol !== "legacy" && log.protocol !== "ncbl")
  ) {
    throw new Error("无效的 NCM 请求上下文");
  }
  useSessionIp = sessionIp;
  playbackLog = log;
};

/** 读取本次运行的播放日志参数 */
export const getNeteasePlaybackLog = (): NeteasePlaybackLog => playbackLog;

/** 会更新登录凭据或网页 SDK 状态的接口 */
const SESSION_MUTATING: ReadonlySet<string> = new Set([
  "login",
  "login_cellphone",
  "login_refresh",
  "register_anonimous",
  "scrobble",
  "song_like",
  "artist_sub",
  "album_sub",
  "playlist_create",
  "playlist_desc_update",
  "playlist_subscribe",
  "playlist_tracks",
]);

/** 不采用缓存的实时接口 */
const NON_CACHEABLE: ReadonlySet<string> = new Set([
  "audio_match",
  "captcha_sent",
  "captcha_verify",
  "login",
  "login_cellphone",
  "login_qr_check",
  "login_qr_create",
  "login_qr_key",
  "login_refresh",
  "login_status",
  "logout",
  "register_anonimous",
  "deviceinfo_center_upload",
  "song_url",
  "song_url_v1",
  "recommend_resource",
  "personal_fm_mode",
  "song_download_url",
  "scrobble",
  "scrobble_v1",
  "daily_signin",
  "song_like",
  "likelist",
  "album_sublist",
  "artist_sublist",
  "user_level",
  "user_record",
  "record_recent_song",
  "artist_sub",
  "playlist_create",
  "playlist_delete",
  "playlist_tracks",
  "playlist_subscribe",
  "playlist_name_update",
  "playlist_desc_update",
  "playlist_order_update",
  "playlist_detail",
  "user_playlist",
  "user_subcount",
  "user_cloud",
  "user_cloud_del",
  "cloud_match",
  "cloud_upload_check",
  "cloud_nos_token",
  "cloud_upload_info",
  "cloud_pub",
  "cloud_upload_check_v2",
  "cloud_song_import",
  "album_sub",
  "playmode_intelligence",
  "homepage_more_rcmd_song",
  "personal_fm",
  "fm_trash",
  "recommend_songs",
]);

/** 公开接口及仅使用已有登录凭据的请求无需建立匿名会话 */
const SESSIONLESS: ReadonlySet<string> = new Set(["audio_match", "song_dynamic_cover"]);

/** 国内 IP 前缀池 */
const CN_IP_PREFIXES = [
  "116.25",
  "121.8",
  "120.36",
  "39.144",
  "117.136",
  "223.104",
  "171.8",
  "182.140",
];

/** 本会话的国内 IP */
let cachedRealIp = "";
const sessionRealIp = (): string => {
  if (!cachedRealIp) {
    const prefix = CN_IP_PREFIXES[Math.floor(Math.random() * CN_IP_PREFIXES.length)];
    const third = Math.floor(Math.random() * 256);
    const fourth = 1 + Math.floor(Math.random() * 254);
    cachedRealIp = `${prefix}.${third}.${fourth}`;
  }
  return cachedRealIp;
};

/** 内存缓存 */
let deviceReady = false;
let sessionVersion = 0;
let accountController = new AbortController();
let anonymousSessionPromise: Promise<void> | null = null;

const syncDeviceState = (session: Record<string, string>): void => {
  if (session.deviceId) setDeviceId(session.deviceId);
  setAnonymousToken(session.MUSIC_A || "");
};

/** 首次使用时从已恢复的 NCM 会话同步匿名设备信息 */
const loadSession = (): Record<string, string> => {
  const cookies = getSessionCookies("netease");
  if (!deviceReady) {
    syncDeviceState(cookies);
    deviceReady = true;
  }
  return cookies;
};

/** 终止旧凭据的请求，网页会话与在途游客注册也随账号切换重置 */
const resetAccountRequests = (): void => {
  qrLogin.cancel();
  anonymousSessionPromise = null;
  accountController.abort(new Error("平台会话已变更，请求已取消"));
  accountController = new AbortController();
  resetWebClientSession();
};

/**
 * 写入会话，账号更换时停止旧请求，日常续期保留同账号的在途读取
 * @param cookies - 新的会话 Cookie
 * @param replaceAccount - 凭据来自显式登录或登出
 */
const persistSession = (cookies: Record<string, string>, replaceAccount = true): void => {
  if (replaceAccount) resetAccountRequests();
  else if (loadSession().MUSIC_U !== cookies.MUSIC_U) resetWebClientSession();
  sessionVersion++;
  syncDeviceState(cookies);
  if (replaceAccount) saveSessionCookies("netease", cookies, "login");
  else saveSessionCookies("netease", cookies);
};

/** 换号或登出时中止跨多次请求的任务，正常续期不影响当前任务 */
export const getNeteaseSessionSignal = (): AbortSignal => accountController.signal;

/** 播放上报和动态封面读取凭据副本，系统密钥不可用时跳过这些附加操作 */
export const getNeteaseCookies = (): Record<string, string> =>
  isSessionAvailable("netease") ? { ...loadSession() } : {};

/** 完整替换当前 NCM 登录并丢弃关联缓存 */
export const setNeteaseCookies = (cookies: Record<string, string>): void => {
  persistSession(cookies);
  cacheClear();
};

/** 仅沿用当前设备的匿名字段，登录凭据由本次授权完整提供 */
export const mergeNeteaseCookies = (patch: Record<string, string>): void => {
  const { MUSIC_A, deviceId } = loadSession();
  setNeteaseCookies({
    ...(MUSIC_A ? { MUSIC_A } : {}),
    deviceId: deviceId || getDeviceId(),
    ...patch,
  });
};

/** 退出时保留匿名设备，无登录态时不中止在途公开请求 */
export const clearNeteaseCookies = (): void => {
  const { MUSIC_A, deviceId, MUSIC_U } = loadSession();
  if (MUSIC_U) resetAccountRequests();
  else qrLogin.cancel();
  sessionVersion++;
  resetXeapiKey();
  const device = { ...(MUSIC_A ? { MUSIC_A } : {}), ...(deviceId ? { deviceId } : {}) };
  syncDeviceState(device);
  if (Object.keys(device).length) clearSessionCookies("netease", device);
  else clearSessionCookies("netease");
  cacheClear();
};

/** set-cookie 数组 → 扁平对象（只取 key=value，忽略 Path/Domain/Max-Age 等属性） */
const parseSetCookie = (arr: string[]): Record<string, string> => {
  const out: Record<string, string> = {};
  for (const raw of arr) {
    const first = raw.split(";")[0];
    const eq = first.indexOf("=");
    if (eq <= 0) continue;
    const key = first.slice(0, eq).trim();
    const val = first.slice(eq + 1).trim();
    if (key) out[key] = val;
  }
  return out;
};

/** 确保未登录时已有稳定的 MUSIC_A 与 deviceId */
export const ensureNeteaseAnonymousSession = async (): Promise<void> => {
  const sessionState = loadSession();
  if (sessionState.MUSIC_U || sessionState.MUSIC_A || getAnonymousToken()) return;
  if (anonymousSessionPromise) return anonymousSessionPromise;

  const task = (async () => {
    const session = loadSession();
    const { signal } = accountController;
    const result = await modules.register_anonimous(
      { cookie: { ...session } },
      (uri, data, options) => createRequest(uri, data, { ...options, signal }),
    );
    signal.throwIfAborted();
    const body = result.body as { token?: unknown };
    const patch = parseSetCookie(result.cookie ?? []);
    const token = typeof body.token === "string" ? body.token : patch.MUSIC_A;
    if (!token) throw new Error("netease anonymous registration missing MUSIC_A");
    persistSession(
      {
        ...loadSession(),
        ...patch,
        MUSIC_A: token,
        deviceId: getDeviceId(),
      },
      false,
    );
    cacheClear();
    neteaseLog.info("游客会话初始化成功");
  })().finally(() => {
    if (anonymousSessionPromise === task) anonymousSessionPromise = null;
  });
  anonymousSessionPromise = task;
  return task;
};

/**
 * 调用注册模块或原始业务路径，复用宿主会话与加密层
 * @param name - 接口模块名或 /api/ 业务路径
 * @param params - 业务参数，登录状态由宿主注入
 * @returns 原始响应状态与业务正文
 */
export const callNetease = async (
  name: string,
  params: Record<string, unknown> = {},
): Promise<{ status: number; body: any }> => {
  if (name === "login_qr_key") qrLogin.cancel();
  if (name === "login_qr_cancel" || name === "login_qr_commit") {
    const key = String(params.key ?? "");
    if (name === "login_qr_cancel") qrLogin.cancel(key);
    else qrLogin.commit(key);
    return { status: 200, body: { code: 200 } };
  }

  // 原始业务路径复用同一登录态与加密层，不接受完整 URL 或路径跳转
  const rawPath = /^\/api\/[a-zA-Z0-9_/-]+$/.test(name);
  const fn: NeteaseModule | undefined = Object.hasOwn(modules, name)
    ? modules[name]
    : rawPath
      ? (query, request) => {
          const {
            cookie: _cookie,
            crypto: _crypto,
            client: _client,
            ua: _ua,
            realIP: _realIP,
            ip: _ip,
            domain: _domain,
            e_r: _e_r,
            ...data
          } = query;
          const options = createOption(query, "api");
          if (options.crypto === "api") options.domain = DOMAIN;
          return request(name, data, options);
        }
      : undefined;
  if (!fn) throw new Error(`unknown netease api: ${name}`);

  const isSessionEndpoint =
    name.startsWith("login") ||
    name.startsWith("captcha") ||
    name === "logout" ||
    name === "register_anonimous";
  const { signal } = accountController;
  if (!isSessionEndpoint && !SESSIONLESS.has(name) && params.cookie === undefined) {
    await ensureNeteaseAnonymousSession();
    signal.throwIfAborted();
  }
  const session = loadSession();

  const cacheable =
    !rawPath &&
    !name.startsWith("user_") &&
    params.cookie === undefined &&
    !NON_CACHEABLE.has(name);
  const cacheKey = cacheable ? buildCacheKey(name, [useSessionIp, params]) : "";
  if (cacheable) {
    const hit = cacheGet(cacheKey);
    if (hit) return hit;
  }

  const query: Query = {
    ...params,
    cookie:
      typeof params.cookie === "string"
        ? cookieToJson(params.cookie)
        : (params.cookie as Record<string, string> | undefined) || { ...session },
  };

  if (useSessionIp && query.realIP === undefined) {
    query.realIP = sessionRealIp();
  }

  const requestSessionVersion = sessionVersion;
  const stageLogin =
    name === "login_qr_check" ? qrLogin.begin(String(params.key ?? "")) : undefined;
  const res = await fn(query, (uri, data, options) =>
    createRequest(uri, data, { ...options, signal }),
  ).catch((error: unknown) => {
    signal.throwIfAborted();
    if (session.MUSIC_U !== loadSession().MUSIC_U) throw new Error("平台凭据已更新，请重试");
    throw error;
  });
  signal.throwIfAborted();
  if (stageLogin) {
    const { code, nickname, avatarUrl } = res.body;
    const body = { code, nickname, avatarUrl };
    if (Number(body.code) === 803) {
      const patch = parseSetCookie(res.cookie);
      if (!patch.MUSIC_U) throw new Error("NCM 扫码响应缺少登录凭据");
      stageLogin(() => mergeNeteaseCookies(patch));
    }
    return { status: res.status, body };
  }
  /** 旧会话的响应不能覆盖登出或切换账号后的凭据与缓存 */
  if (requestSessionVersion !== sessionVersion) {
    if (name === "login_refresh") return { status: res.status, body: { renewed: false } };
    return { status: res.status, body: res.body };
  }

  /** 保留登录续期和网页 SDK 产生的会话状态 */
  if (SESSION_MUTATING.has(name)) {
    const patch = parseSetCookie(res.cookie ?? []);
    if (name === "register_anonimous") {
      const token = (res.body as { token?: unknown }).token;
      if (typeof token === "string") patch.MUSIC_A = token;
      patch.deviceId = getDeviceId();
    }
    if (Object.keys(patch).length) {
      const replaceAccount = name === "login" || name === "login_cellphone";
      persistSession({ ...loadSession(), ...patch }, replaceAccount);
      cacheClear();
    }
  }

  const value = { status: res.status, body: res.body };
  if (cacheable && res.status === 200 && Number((res.body as { code?: unknown }).code) === 200) {
    cacheSet(cacheKey, value);
  }

  return value;
};
