import path from "node:path";
import { utilityProcess, type UtilityProcess, app } from "electron";
import type { PlatformProgress } from "@splayer/sdk";
import {
  HEARTBEAT_INTERVAL,
  HEARTBEAT_MAX_MISSES,
  PLUGIN_LOAD_TIMEOUT,
  PluginErrorCodes,
} from "@shared/defaults/plugin-api";
import { getNetworkProxyUrl } from "@main/utils/proxy";
import { pluginLog } from "@main/utils/logger";
import {
  serializePluginError,
  type HostCall,
  type PluginLoadSpec,
  type WorkerOperation,
  type WorkerRequest,
  type WorkerResponse,
  type SessionChange,
} from "./protocol";

export interface CallOptions {
  signal?: AbortSignal;
  /**
   * 接收当前任务的增量结果
   * @param event - 单次列表或上传进度
   */
  progress?: (event: PlatformProgress) => void;
  /**
   * 暂存待提交的凭据更新
   * @param update - 本次操作的会话变更
   */
  session?: (update: SessionChange) => void;
}

interface Pending extends CallOptions {
  instance: number;
  signal: AbortSignal;
  platform?: string;
  /**
   * 结束一次在途操作
   * @param error - 失败时的错误
   * @param data - 插件返回的业务数据
   */
  finish: (error?: Error, data?: unknown) => void;
}

/** 由插件目录绑定插件实例，第三方代码无法通过参数更改归属 */
export interface HostBinding {
  id: string;
  signal: AbortSignal;
  /**
   * 执行当前实例可以访问的宿主服务
   * @param request - 服务请求
   * @param signal - 所属操作的取消信号
   * @param platform - 由宿主确认的平台标识
   * @returns 宿主服务结果
   */
  dispatch: (request: HostCall, signal: AbortSignal, platform?: string) => Promise<unknown>;
}

/**
 * 用稳定错误码区分超时、取消与进程退出
 * @param code - 宿主定义的错误码
 * @param message - 允许交给调用方的提示
 * @returns 带可判断错误码的异常
 */
export const pluginError = (code: string, message: string): Error =>
  Object.assign(new Error(message), { code });

/** 所有按需激活的插件共享一个 Node 进程和一份等待表 */
class PluginHost {
  private child?: UtilityProcess;
  private starting?: Promise<void>;
  private ready?: () => void;
  private failed?: (error: Error) => void;
  private startupTimer?: NodeJS.Timeout;
  private heartbeat?: NodeJS.Timeout;
  private generation = 0;
  private seq = 0;
  private readonly pending = new Map<number, Pending>();
  private readonly bindings = new Map<number, HostBinding>();
  onCrash?: () => void;
  onStable?: () => void;

  /** 等待首次启动，旧进程迟到的退出和回复直接丢弃 */
  private start(): Promise<void> {
    if (this.starting) return this.starting;
    const gen = ++this.generation;
    const child = utilityProcess.fork(
      path.join(app.getAppPath(), "out", "main", "host.worker.js"),
      [],
      { serviceName: "splayer-plugin-host", stdio: "pipe" },
    );
    this.child = child;
    this.starting = new Promise((resolve, reject) => {
      this.ready = resolve;
      this.failed = reject;
      this.startupTimer = setTimeout(() => this.reset(true), PLUGIN_LOAD_TIMEOUT);
    });
    child.on("message", (msg: WorkerResponse) => {
      if (gen === this.generation) this.receive(msg);
    });
    child.once("exit", () => {
      if (gen === this.generation) this.reset(true);
    });
    // 原生模块的标准输出可能包含请求正文，宿主只接收显式的插件诊断消息
    child.stdout?.resume();
    child.stderr?.resume();
    return this.starting;
  }

  /** 进程就绪或播放器代理变更时同步地址，不为配置变更启动插件进程 */
  syncProxy(): void {
    if (this.child) this.send({ kind: "proxy", url: getNetworkProxyUrl() });
  }

  /** 健康时维持低频心跳，仅在没有收到回复时快速复核 */
  private monitor(): void {
    let missed = 0;
    let healthy = 0;
    /** 只保留一个心跳计时器，连续三次无应答才判定进程卡死 */
    const ping = (): void => {
      if (missed >= HEARTBEAT_MAX_MISSES) {
        this.reset(true);
        return;
      }
      if (missed) healthy = 0;
      missed++;
      this.send({ kind: "ping" });
      this.heartbeat = setTimeout(ping, 1500);
    };
    /** 恢复正常间隔，前一轮迟到的重复回复不计入稳定次数 */
    this.pong = () => {
      if (!missed) return;
      missed = 0;
      if (++healthy === HEARTBEAT_MAX_MISSES) this.onStable?.();
      clearTimeout(this.heartbeat);
      this.heartbeat = setTimeout(ping, HEARTBEAT_INTERVAL);
    };
    this.heartbeat = setTimeout(ping, HEARTBEAT_INTERVAL);
  }
  private pong?: () => void;

  /**
   * 检查重启宿主是否会中断其他插件的请求
   * @param instance - 即将停用的实例
   */
  hasOtherRequests(instance: number): boolean {
    for (const task of this.pending.values()) {
      if (task.instance !== instance) return true;
    }
    return false;
  }

  /**
   * 按代次释放所有请求，下一次真实调用会重新加载模块
   * @param crashed - 是否由非预期退出或心跳超时触发
   */
  reset(crashed = false): void {
    this.generation++;
    const child = this.child;
    this.child = undefined;
    this.starting = undefined;
    clearTimeout(this.startupTimer);
    clearTimeout(this.heartbeat);
    const error = pluginError(PluginErrorCodes.WORKER_CRASHED, "插件进程已退出");
    this.failed?.(error);
    this.ready = undefined;
    this.failed = undefined;
    this.pong = undefined;
    for (const task of this.pending.values()) task.finish(error);
    this.bindings.clear();
    child?.kill();
    if (crashed) this.onCrash?.();
  }

  /**
   * 初始化等待表后发送请求，任何退出路径均移除计时器和取消监听
   * @param op - 带有目标实例号的操作
   * @param timeout - 最长等待毫秒数，undefined 表示不启动计时器
   * @param options - 取消信号、进度与会话变更接收方
   * @returns 插件返回的业务数据
   */
  async request(
    op: WorkerOperation,
    timeout: number | undefined,
    options: CallOptions = {},
  ): Promise<unknown> {
    const binding = this.bindings.get(op.instance);
    if (!binding) throw pluginError(PluginErrorCodes.NOT_READY, "插件实例已失效");
    const signal = options.signal;
    signal?.throwIfAborted();
    const requestId = ++this.seq;
    const ctrl = new AbortController();
    return new Promise((resolve, reject) => {
      /**
       * 移除当前等待项并使其关联的宿主请求失效
       * @param error - 超时、取消或处理异常
       * @param data - 插件进程返回的业务数据
       */
      const finish = (error?: Error, data?: unknown) => {
        if (!this.pending.delete(requestId)) return;
        clearTimeout(timer);
        signal?.removeEventListener("abort", abort);
        ctrl.abort();
        if (error) reject(error);
        else resolve(data);
      };
      /**
       * 同时停止插件任务和调用方等待
       * @param code - 取消或超时错误码
       * @param message - 返回给调用方的提示
       */
      const cancel = (code: string, message: string) => {
        if (op.kind === "invoke") this.send({ kind: "cancel", instance: op.instance, requestId });
        finish(pluginError(code, message));
      };
      /** 将调用方中止传递到插件进程 */
      const abort = () => cancel(PluginErrorCodes.CANCELLED, "插件调用已取消");
      let timer: NodeJS.Timeout | undefined;
      if (timeout !== undefined) {
        const code =
          op.kind === "activate" ? PluginErrorCodes.LOAD_TIMEOUT : PluginErrorCodes.REQUEST_TIMEOUT;
        timer = setTimeout(() => cancel(code, "插件调用超时"), timeout);
      }
      this.pending.set(requestId, {
        instance: op.instance,
        finish,
        signal: ctrl.signal,
        progress: options.progress,
        session: options.session,
        platform: op.kind === "invoke" ? op.scope?.id : undefined,
      });
      signal?.addEventListener("abort", abort, { once: true });
      try {
        this.child!.postMessage({ ...op, requestId } satisfies WorkerRequest);
      } catch {
        finish(pluginError(PluginErrorCodes.HANDLER_ERROR, "插件请求发送失败"));
      }
    });
  }

  /**
   * 加载过程中若用户停用插件，不向迟到的进程发送入口路径
   * @param instance - 新激活实例的唯一编号
   * @param binding - 实例生存期与可反向调用的服务
   * @param spec - 已校验的本地入口、清单和配置
   */
  async activate(instance: number, binding: HostBinding, spec: PluginLoadSpec): Promise<void> {
    this.bindings.set(instance, binding);
    await this.start();
    binding.signal.throwIfAborted();
    await this.request({ kind: "activate", instance, spec }, PLUGIN_LOAD_TIMEOUT, {
      signal: binding.signal,
    });
  }

  /**
   * 立即撤销调用权限，限时等待插件清理，最后一个插件退出时释放整个进程
   * @param instance - 待释放的实例编号
   */
  async deactivate(instance: number): Promise<void> {
    const binding = this.bindings.get(instance);
    if (!binding) return;
    for (const [requestId, task] of this.pending) {
      if (task.instance !== instance) continue;
      this.send({ kind: "cancel", instance, requestId });
      task.finish(pluginError(PluginErrorCodes.CANCELLED, "插件已停用"));
    }
    if (!this.ready && this.child) {
      try {
        await this.request({ kind: "deactivate", instance }, 1500);
      } catch {
        if (this.bindings.has(instance)) this.reset(true);
      }
    }
    this.bindings.delete(instance);
    if (!this.bindings.size && this.child) this.reset();
  }

  /**
   * 无需等待响应的事件只投递给当前插件进程
   * @param message - 无需请求回执的进程消息
   */
  send(message: WorkerRequest): void {
    try {
      this.child?.postMessage(message);
    } catch {
      pluginLog.warn("插件消息发送失败", message.kind);
    }
  }

  /**
   * 反向服务继承发起请求的取消信号与平台，停用后不再回复
   * @param binding - 实例绑定的宿主服务
   * @param message - 由插件发起的反向调用
   */
  private async dispatch(binding: HostBinding, message: HostCall): Promise<void> {
    const { instance, callId, requestId } = message;
    const task = this.pending.get(requestId);
    if (requestId !== 0 && task?.instance !== instance) return;
    const signal = task?.signal ?? binding.signal;
    try {
      const data = await binding.dispatch(message, signal, task?.platform);
      if (!signal.aborted) this.send({ kind: "reply", instance, callId, data });
    } catch (error) {
      if (!signal.aborted)
        this.send({ kind: "reply", instance, callId, error: serializePluginError(error) });
    }
  }

  /**
   * 核对来源实例后再提交会话或增量数据
   * @param message - 已通过进程代次检查的返回消息
   */
  private receive(message: WorkerResponse): void {
    if (message.kind === "ready") {
      if (!this.ready) return;
      clearTimeout(this.startupTimer);
      this.syncProxy();
      this.monitor();
      this.ready();
      this.ready = undefined;
      this.failed = undefined;
      return;
    }
    if (message.kind === "pong") {
      this.pong?.();
      return;
    }
    if (!("instance" in message)) return;
    const binding = this.bindings.get(message.instance);
    if (!binding) return;
    if (message.kind === "result" || message.kind === "progress") {
      const task = this.pending.get(message.requestId);
      if (task?.instance !== message.instance) return;
      try {
        if (message.kind === "progress") {
          if (!binding.signal.aborted) task.progress?.(message.event);
          return;
        }
        if (message.session && !binding.signal.aborted) task.session?.(message.session);
        task.finish(
          message.error ? pluginError(message.error.code, message.error.message) : undefined,
          message.data,
        );
      } catch (error) {
        this.send({ kind: "cancel", instance: message.instance, requestId: message.requestId });
        task.finish(error as Error);
      }
      return;
    }
    if (binding.signal.aborted) return;
    if (message.kind === "host") void this.dispatch(binding, message);
    else if (message.kind === "log" && !app.isPackaged) {
      const text = message.args.join(" ");
      if (!/(?:https?:|cookie|token|authorization|[a-z]:[\\/]|\bsecret\b)/i.test(text))
        pluginLog[message.level](binding.id, text.slice(0, 512));
    }
  }
}

export const pluginHost = new PluginHost();
