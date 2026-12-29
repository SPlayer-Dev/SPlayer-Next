import { PluginErrorCodes } from "@shared/defaults/plugin-api";
import type {
  Credentials,
  PackageManifest,
  PlatformCapability,
  PlatformOptions,
  PlatformProgress,
  PlaybackEventKind,
} from "@splayer/sdk";
import type { PluginErrorPayload } from "@shared/types/plugin";

/** 仅用于主进程与插件进程之间的反向调用 */
export type HostCallMethod =
  | "storage.get"
  | "storage.set"
  | "storage.remove"
  | "storage.keys"
  | "player.play"
  | "player.pause"
  | "player.next"
  | "player.prev"
  | "player.seek"
  | "player.setVolume"
  | "player.getPosition"
  | "player.stop"
  | "player.playTrack"
  | "player.addToQueue"
  | "player.setPlayMode"
  | "player.getQueue"
  | "player.getStatus"
  | "player.getNowPlaying"
  | "music.searchOnline"
  | "music.searchLibrary"
  | "web.login"
  | "web.evaluate"
  | "notify";

/** 入口只在首次激活时发送，不向渲染端公开 */
export interface PluginLoadSpec {
  manifest: PackageManifest;
  entry: string;
  locale: string;
  appVersion: string;
  settings: Record<string, unknown>;
}

/** 补充请求仅绑定目标 ID，只有主平台请求传递账号与平台设置 */
export type PlatformScope =
  | { id: string }
  | {
      id: string;
      version: number;
      credentials: Credentials;
      settings: PlatformOptions;
    };

/** 仅宿主接收的凭据变更，成功和明确失效分开处理 */
export interface SessionChange {
  credentials: Credentials;
  reason?: "login" | "logout" | "expired";
}

/** 每个激活实例具有唯一编号，避免重复启停后接收旧消息 */
interface InstanceMessage {
  instance: number;
}

/** 需要回复的调用由宿主统一分配请求号 */
interface Request extends InstanceMessage {
  requestId: number;
}

/** 一次业务调用的输入，菜单操作不携带平台会话 */
export interface InvokeOperation extends InstanceMessage {
  kind: "invoke";
  action: PlatformCapability | "menuClick";
  params: unknown;
  scope?: PlatformScope;
}

/** 只有需要等待结果的操作才由宿主分配新请求号 */
export type WorkerOperation =
  | (InstanceMessage & { kind: "activate"; spec: PluginLoadSpec })
  | (InstanceMessage & { kind: "deactivate" })
  | InvokeOperation;

/** 主进程发往插件执行进程 */
export type WorkerRequest =
  | { kind: "ping" }
  | { kind: "proxy"; url: string | null }
  | (WorkerOperation & { requestId: number })
  | (Request & { kind: "cancel" })
  | (InstanceMessage & {
      kind: "reply";
      callId: number;
      data?: unknown;
      error?: PluginErrorPayload;
    })
  | (InstanceMessage & { kind: "event"; event: PlaybackEventKind; data: unknown })
  | (InstanceMessage & { kind: "settings"; values: Record<string, unknown> });

/** 反向服务只允许使用发送请求时绑定的实例 */
export interface HostCall extends Request {
  kind: "host";
  callId: number;
  method: HostCallMethod;
  args: unknown[];
}

/** 插件进程发往主进程 */
export type WorkerResponse =
  | { kind: "ready" | "pong" }
  | HostCall
  | (Request & { kind: "progress"; event: PlatformProgress })
  | (Request & {
      kind: "result";
      data?: unknown;
      error?: PluginErrorPayload;
      session?: SessionChange;
    })
  | (InstanceMessage & { kind: "log"; level: "debug" | "info" | "warn" | "error"; args: string[] });

/**
 * 跨进程传递插件错误原文，缺少说明时显示错误码
 * @param error - 插件抛出的异常
 * @param fallbackCode - 异常未提供错误码时使用的默认值
 * @returns 错误码和消息，不传递堆栈或请求对象
 */
export const serializePluginError = (
  error: unknown,
  fallbackCode: string = PluginErrorCodes.HANDLER_ERROR,
): PluginErrorPayload => {
  const data = error && typeof error === "object" ? error : {};
  const value = "code" in data ? data.code : undefined;
  const code =
    typeof value === "number" || typeof value === "string" ? String(value) : fallbackCode;
  const message = "message" in data ? data.message : error;
  return { code, message: typeof message === "string" && message.trim() ? message : code };
};
