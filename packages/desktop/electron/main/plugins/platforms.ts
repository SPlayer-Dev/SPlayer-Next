import { checkPlatformInput } from "@splayer/sdk";
import type {
  AccountStatus,
  PlatformCapability,
  PlatformInput,
  PlatformProgress,
  PlatformResult,
  PlatformProfile,
  QrCode,
  QrLoginStatus,
  QrQuery,
  Track,
} from "@splayer/sdk";
import type { RegisteredPlatform } from "@shared/types/plugin";
import { findLinkProvider } from "@shared/utils/platformLink";
import { PluginErrorCodes } from "@shared/defaults/plugin-api";
import { commitSession, platformSession } from "@main/services/platformSessions";
import { pluginLog } from "@main/utils/logger";
import { pluginRegistry } from "./registry";
import { pluginError } from "./host-process";
import type { SessionChange } from "./protocol";
import { checkProgress, checkRequestOwner, checkResult } from "./validation";

interface RequestOptions {
  /** 当前主平台实例 */
  instance?: number;
  /** 指定提供方实例，省略时使用主平台 */
  provider?: number;
  signal?: AbortSignal;
  /**
   * 传递本次调用的中间进度
   * @param event - 已经校验的进度数据
   */
  progress?: (event: PlatformProgress) => void;
}

interface LoginTransaction {
  instance: number;
  lifetime: AbortController;
  key?: string;
  method?: string;
}

/** 每个平台只保留当前登录，二维码的有效期由插件判断 */
const logins = new Map<string, LoginTransaction>();

/**
 * 结束当前登录，阻止迟到的响应提交候选凭据
 * @param id - 需要取消登录的平台标识
 */
export const cancelLogin = (id: string): void => {
  const current = logins.get(id);
  if (!current) return;
  logins.delete(id);
  current.lifetime.abort();
};

/**
 * 开始登录时撤销旧事务，检查和提交只接受当前插件实例签发的二维码
 * @param platform - 已确定归属的在线平台
 * @param action - 登录操作类型
 * @param query - 本次登录请求的参数
 * @returns 当前操作关联的事务，非登录操作返回空
 */
const loginFor = (
  platform: RegisteredPlatform,
  action: PlatformCapability,
  query: unknown,
): LoginTransaction | undefined => {
  const { id, instance } = platform;
  if (action === "auth.logout" || action === "auth.qrCancel") {
    if (action === "auth.logout" || logins.get(id)?.key === (query as QrQuery).key) cancelLogin(id);
    return;
  }
  if (action === "auth.qrCreate") {
    const method = (query as QrQuery).method;
    const methods = platform.auth?.qrMethods;
    if (methods?.length ? !methods.some((item) => item.key === method) : method !== "default")
      throw new Error("扫码登录方式不可用");
  }
  if (action === "auth.login" || action === "auth.web" || action === "auth.qrCreate") {
    cancelLogin(id);
    const next = {
      instance,
      lifetime: new AbortController(),
      method: (query as QrQuery)?.method,
    };
    logins.set(id, next);
    return next;
  }
  if (action === "auth.qrCheck" || action === "auth.qrCommit") {
    const current = logins.get(id);
    const { key, method } = query as QrQuery;
    if (
      !current ||
      current.instance !== instance ||
      key !== current.key ||
      method !== current.method
    )
      throw new Error("登录事务已过期");
    return current;
  }
  return undefined;
};

/**
 * 登录由平台响应和用户操作结束，其他能力按任务类型限制等待时间
 * @param method - 本次请求的能力
 * @returns 宿主等待的毫秒数，undefined 表示不另设超时
 */
const deadline = (method: PlatformCapability): number | undefined => {
  if (method.startsWith("auth.")) return undefined;
  if (method === "cloud.upload") return 30 * 60_000;
  if (method === "resource.playlist" || method === "library.likedTracks") return 120_000;
  if (method === "playback.resolve" || method === "playback.download") return 20_000;
  return 15_000;
};

/**
 * 仅传递公开曲目字段，避免把本地路径、服务器信息和平台私有标识传给补充插件
 * @param track - 原始歌曲
 * @param platform - 目标平台
 * @returns 供补充查询使用的曲目信息
 */
const publicTrack = (track: Track, platform: string): Track => {
  if (track.ownerId || track.cloud) throw new Error("私人或云盘曲目不参与补充匹配");
  const own = track.source === platform;
  return {
    source: track.source,
    id: own ? track.id : "",
    title: track.title,
    duration: track.duration,
    artists: track.artists.map(({ name, id }) => ({ name, id: own ? id : undefined })),
    album: track.album && { name: track.album.name, id: own ? track.album.id : undefined },
    extId: own ? track.extId : undefined,
    mediaId: own ? track.mediaId : undefined,
    lyricId: own ? track.lyricId : undefined,
  };
};

/**
 * 按当前平台归属调用能力，扫码仅在等待查询或提交时保留登录事务
 * @param id - 目标平台的稳定标识
 * @param action - 本次请求的公开能力
 * @param input - 该能力的业务参数
 * @param options - 页面实例、取消信号和可选的分批回调
 * @returns 经过来源绑定与结构校验的业务结果
 */
export const invokePlatform = async <K extends PlatformCapability>(
  id: string,
  action: K,
  input: PlatformInput<K>,
  options: RequestOptions = {},
): Promise<PlatformResult<K>> => {
  const platform = pluginRegistry.platform(id);
  if (!platform || (options.instance !== undefined && options.instance !== platform.instance))
    throw pluginError(PluginErrorCodes.NOT_READY, "平台已停用或变更");
  const owner = platform.pluginId;
  const rt = pluginRegistry.getRuntime(owner);
  if (!rt?.enabled) throw pluginError(PluginErrorCodes.NOT_READY, "平台已停用或变更");
  checkPlatformInput(action, input);
  options.signal?.throwIfAborted();
  const current = platformSession(owner, id);
  checkRequestOwner(platform, action, input, current.signedIn ? current.userId : undefined);
  if (options.provider !== undefined && options.provider !== platform.instance) {
    const provider = platform.extensions.find((p) => p.instance === options.provider);
    const extension = provider && pluginRegistry.getRuntime(provider.pluginId);
    if (
      !extension ||
      extension.instance !== provider.instance ||
      !provider.capabilities.includes(action)
    )
      throw pluginError(PluginErrorCodes.ACTION_UNSUPPORTED, "补充能力已变更或不可用");
    const params =
      input && "track" in input && input.track
        ? { ...input, track: publicTrack(input.track, id) }
        : input;
    const signals = [rt.lifetime.signal, current.lifetime.signal];
    if (options.signal) signals.push(options.signal);
    const signal = AbortSignal.any(signals);
    const raw = await pluginRegistry.invoke(
      extension,
      action,
      params,
      deadline(action),
      { signal },
      { id },
    );
    signal.throwIfAborted();
    if (pluginRegistry.platform(id)?.instance !== platform.instance || !extension.enabled)
      throw pluginError(PluginErrorCodes.NOT_READY, "平台或补充插件已停用");
    return checkResult(action, raw, id) as PlatformResult<K>;
  }
  const implemented = platform.capabilities.includes(action);
  const localCleanup =
    (action === "auth.logout" && platform.auth) ||
    (action === "auth.qrCancel" && platform.capabilities.includes("auth.qrCreate"));
  if (!implemented && !localCleanup)
    throw pluginError(PluginErrorCodes.ACTION_UNSUPPORTED, "平台未提供此能力");
  const { version, credentials } = current;
  if (action === "link.parse") {
    const { url } = input as PlatformInput<"link.parse">;
    if (findLinkProvider(url, pluginRegistry.snapshot().platforms)?.id !== id)
      throw new Error("链接未归属当前平台");
  }
  const login = loginFor(platform, action, input);
  // 先撤销旧会话，远端注销只能使用本次捕获的凭据，不能阻塞换号或恢复旧身份
  if (action === "auth.logout") {
    await commitSession(owner, id, version, { credentials: {}, reason: "logout" });
    if (current.version !== version + 1) return undefined as PlatformResult<K>;
  }
  if (!implemented) return undefined as PlatformResult<K>;
  const signals = [current.lifetime.signal];
  if (options.signal) signals.push(options.signal);
  if (login) signals.push(login.lifetime.signal);
  const signal = AbortSignal.any(signals);
  let change: SessionChange | undefined;
  let keepLogin = false;
  try {
    const raw = await pluginRegistry.invoke(
      rt,
      action,
      input,
      deadline(action),
      {
        signal,
        /**
         * 校验后再向当前请求发送中间结果
         * @param event - 插件推送的进度数据
         */
        progress: (event) => {
          signal.throwIfAborted();
          checkProgress(
            action,
            event,
            id,
            input && "uploadId" in input ? input.uploadId : undefined,
          );
          options.progress?.(event);
        },
        /**
         * 暂存更新，业务结果与请求代次均有效时才提交
         * @param update - 插件要求替换的会话材料
         */
        session: (update) => {
          change = update;
        },
      },
      { id, version, credentials, settings: platform.options },
    );
    signal.throwIfAborted();
    const data = checkResult(action, raw, id, current.userId);
    if (action === "auth.logout" || action === "auth.qrCancel") return data as PlatformResult<K>;
    if (login && action === "auth.qrCreate") login.key = (data as QrCode).key;
    // 登录候选校验未通过时保留正在使用的账号和设备信息
    if (login && (action === "auth.login" || action === "auth.web") && data === false)
      change = undefined;
    if (
      change?.reason === "login" &&
      (!login || action === "auth.qrCheck" || action === "auth.qrCreate" || data === false)
    )
      throw new Error("当前登录操作不可提交");
    if (
      ((action === "auth.login" && data === true) ||
        (action === "auth.web" && data === true) ||
        action === "auth.qrCommit") &&
      change?.reason !== "login"
    )
      throw new Error("登录未提供有效会话");
    const status = action === "auth.status" ? (data as AccountStatus) : undefined;
    const profile =
      status?.state === "authenticated"
        ? status.profile
        : action === "auth.qrCommit"
          ? (data as PlatformProfile | undefined)
          : undefined;
    if (status?.state === "expired" && !change?.reason)
      change = { credentials: {}, reason: "expired" };
    if (status?.state === "guest" && current.signedIn && !change?.reason)
      change = { credentials: {}, reason: "logout" };
    if (change || (profile && profile.userId !== current.userId)) {
      await commitSession(
        owner,
        id,
        version,
        change ?? { credentials: current.credentials },
        profile?.userId,
      );
      if (pluginRegistry.platform(id)?.instance !== platform.instance)
        throw pluginError(PluginErrorCodes.NOT_READY, "平台已停用或变更");
    }
    keepLogin =
      action === "auth.qrCreate" ||
      (action === "auth.qrCheck" && (data as QrLoginStatus).state !== "expired");
    return data as PlatformResult<K>;
  } catch (error) {
    if (action === "auth.logout") {
      if (!signal.aborted) pluginLog.warn("远端退出未确认，已清除本地登录", id);
      return undefined as PlatformResult<K>;
    }
    if (!signal.aborted && !login && change?.reason === "expired")
      await commitSession(owner, id, version, { credentials: {}, reason: "expired" });
    throw error;
  } finally {
    if (login && !keepLogin && logins.get(id) === login) cancelLogin(id);
  }
};

/** 离开页面、插件停用或卸载后中止所属的登录事务 */
export const releaseInactiveLogins = (): void => {
  for (const [id, current] of logins)
    if (pluginRegistry.platform(id)?.instance !== current.instance) cancelLogin(id);
};
