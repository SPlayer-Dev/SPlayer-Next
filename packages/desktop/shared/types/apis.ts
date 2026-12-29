import type {
  Platform,
  PlatformCapability,
  PlatformInput,
  PlatformProgress,
  PlatformResult,
} from "@splayer/sdk";
import type { PluginErrorPayload } from "./plugin";
/** 会话通知只携带来源和状态，凭据保留在主进程 */
export interface SessionNotice {
  /** 发生变更的在线平台 */
  platform: Platform;
  /** 无法解密、仅内存可用、写入失败、凭据失效或平台登录环境变更 */
  reason: "locked" | "temporary" | "writeFailed" | "expired" | "changed";
}

/** 调用标识只在当前主窗口有效 */
export interface PlatformRequest<K extends PlatformCapability = PlatformCapability> {
  id: string;
  instance: number;
  /** 指定的媒体提供方实例，默认调用平台自身 */
  provider?: number;
  requestId: string;
  /** 是否订阅分批结果 */
  progress?: boolean;
  action: K;
  input: PlatformInput<K>;
}

/** 页面收到的分批结果由请求标识关联 */
export interface PlatformUpdate {
  requestId: string;
  /** null 表示该请求的分批数据已发完 */
  event: PlatformProgress | null;
}

/** 公开业务方法，不提供任意 URL 或宿主方法名的转发 */
export interface ApisApi {
  /** 查询需要显示的会话存储通知 */
  getSessionNotices: () => Promise<SessionNotice[]>;
  /** 监听账号变化 */
  onSessionNotice: (callback: (notice: SessionNotice) => void) => () => void;
  /**
   * 调用清单声明的能力
   * @param request - 绑定来源、实例和业务参数的请求
   * @returns 当前能力的结果或可公开的错误
   */
  invoke: <K extends PlatformCapability>(
    request: PlatformRequest<K>,
  ) => Promise<{ ok: true; data: PlatformResult<K> } | { ok: false; error: PluginErrorPayload }>;
  /**
   * 取消当前窗口发起的请求
   * @param requestId - 待终止的请求标识
   */
  cancel: (requestId: string) => void;
  /**
   * 订阅列表分页和上传任务
   * @param callback - 接收请求标识和分批结果的函数
   * @returns 取消本次订阅的函数
   */
  onProgress: (callback: (update: PlatformUpdate) => void) => () => void;
}
