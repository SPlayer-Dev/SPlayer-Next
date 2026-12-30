import { createPluginFetch, setPluginProxy } from "./host-fetch";
import { pathToFileURL } from "node:url";
import { isDeepStrictEqual } from "node:util";
import {
  describePlugin,
  PlatformError,
  type PlatformContext,
  type PlatformDefinition,
  type PlatformExtension,
  type ExtensionContext,
  type PlaybackEventKind,
  type PluginContext,
  type PluginDefinition,
} from "@splayer/sdk";
import {
  serializePluginError,
  type HostCallMethod,
  type InvokeOperation,
  type PluginLoadSpec,
  type WorkerRequest,
  type WorkerResponse,
  type SessionChange,
} from "./protocol";

const port = process.parentPort;
const instances = new Map<number, Instance>();
let sequence = 0;

/**
 * 只通过父进程端口返回可序列化的业务数据
 * @param message - 要返回给主进程的状态、进度或结果
 */
const send = (message: WorkerResponse): void => port.postMessage(message);

type EventListener = (data: never) => void;

/**
 * 按主进程已校验的能力标识定位模块方法，不向补充插件传递账号上下文
 * @param entry - 当前平台或补充实现
 * @param action - 清单中的模块名和方法名
 * @returns 对应模块声明的业务方法
 */
const platformMethod = (
  entry: PlatformDefinition | PlatformExtension,
  action: InvokeOperation["action"],
): ((query: unknown, context: PlatformContext | ExtensionContext) => unknown) => {
  if (action === "menuClick") throw new Error("无效的平台调用");
  const { module: group, method: name } = action;
  const module = Reflect.get(entry, group);
  const method = module && Reflect.get(module, name);
  if (typeof method !== "function") throw new PlatformError("unsupported", "平台未提供此能力");
  return method;
};

/** 每个插件只保留一组宿主服务、事件和未完成的调用 */
class Instance {
  readonly lifetime = new AbortController();
  readonly tasks = new Map<number, AbortController>();
  readonly calls = new Map<number, (error?: Error, value?: unknown) => void>();
  readonly events = new Map<PlaybackEventKind, Set<EventListener>>();
  readonly changes = new Map<string, Set<(value: unknown) => void>>();
  readonly platforms = new Map<string, PlatformDefinition | PlatformExtension>();
  definition?: PluginDefinition;
  private settings: Record<string, unknown>;

  /**
   * 保存已经过主进程校验的安装数据
   * @param id - 主进程分配的实例编号
   * @param spec - 激活时使用的文件位置和静态信息
   */
  constructor(
    readonly id: number,
    readonly spec: PluginLoadSpec,
  ) {
    this.settings = spec.settings;
  }

  /**
   * 以请求自身的生命期发起反向调用，取消时立即移除等待项
   * @param requestId - 发起反向调用的业务请求号
   * @param signal - 调用方或插件实例的取消信号
   * @param method - 宿主服务标识
   * @param args - 传给服务的参数
   * @returns 宿主服务的执行结果
   */
  private remote<T>(
    requestId: number,
    signal: AbortSignal,
    method: HostCallMethod,
    args: unknown[],
  ): Promise<T> {
    return new Promise((resolve, reject) => {
      signal.throwIfAborted();
      const callId = ++sequence;
      /** 终止已经失去调用方的宿主请求 */
      const abort = () => finish(new PlatformError("cancelled", "宿主调用已取消"));
      /**
       * 释放反向调用的信号监听与等待项
       * @param error - 宿主错误或取消原因
       * @param value - 宿主返回的结果
       */
      const finish = (error?: Error, value?: unknown) => {
        this.calls.delete(callId);
        signal.removeEventListener("abort", abort);
        if (error) reject(error);
        else resolve(value as T);
      };
      this.calls.set(callId, finish);
      signal.addEventListener("abort", abort, { once: true });
      try {
        send({ kind: "host", instance: this.id, requestId, callId, method, args });
      } catch {
        finish(new TypeError("宿主请求无法序列化"));
      }
    });
  }

  /**
   * 绑定当前调用的取消信号，不向插件暴露其他实例
   * @param requestId - 平台调用编号，激活上下文使用零
   * @param signal - 本次调用的有效期限
   * @returns 不包含其他插件信息的宿主服务
   */
  context(requestId: number, signal: AbortSignal): PluginContext {
    /**
     * 用当前调用的身份访问宿主
     * @param method - 宿主方法
     * @param args - 发给宿主的参数
     * @returns 方法的执行结果
     */
    const call = <T>(method: HostCallMethod, ...args: unknown[]) =>
      this.remote<T>(requestId, signal, method, args);
    /**
     * 发送无需返回值的播放控制操作
     * @param method - 播放控制方法
     * @param args - 控制操作需要的参数
     */
    const control = (method: HostCallMethod, ...args: unknown[]) => {
      void call(method, ...args).catch(() => {});
    };
    /**
     * 为当前实例生成指定级别的日志方法
     * @param level - 日志级别
     * @returns 只接收脱敏诊断信息的记录函数
     */
    const log =
      (level: "debug" | "info" | "warn" | "error") =>
      (...args: unknown[]) => {
        if (signal.aborted) return;
        const lines = args
          .slice(0, 8)
          .map((arg) =>
            typeof arg === "string"
              ? arg.slice(0, 256)
              : typeof arg === "number"
                ? String(arg)
                : "[data]",
          );
        send({ kind: "log", level, instance: this.id, args: lines });
      };
    return {
      pluginId: this.spec.manifest.id,
      locale: this.spec.locale,
      appVersion: this.spec.appVersion,
      signal,
      fetch: createPluginFetch(signal),
      /**
       * 通过播放器显示系统通知
       * @param message - 通知正文
       */
      notify: (message) => call("notify", message),
      storage: {
        /**
         * 读取当前插件存储的数据
         * @param key - 插件命名空间内的键
         * @returns 保存的数据或空值
         */
        get: (key) => call("storage.get", key),
        /**
         * 写入此插件的持久化命名空间
         * @param key - 存储键
         * @param value - 待保存的数据
         */
        set: (key, value) => call("storage.set", key, value),
        /**
         * 移除已保存的数据
         * @param key - 存储键
         */
        remove: (key) => call("storage.remove", key),
        /**
         * 枚举当前插件保存的条目
         * @returns 已使用的键
         */
        keys: () => call("storage.keys"),
      },
      music: {
        /**
         * 在其他插件提供的在线平台搜索歌曲
         * @param options - 来源、关键词和分页条件
         * @returns 目标平台返回的曲目页
         */
        searchOnline: (options) => call("music.searchOnline", options),
        /**
         * 搜索本地曲库
         * @param query - 搜索关键词
         * @param limit - 结果数量上限
         * @returns 匹配项及其总数
         */
        searchLibrary: (query, limit) => call("music.searchLibrary", query, limit),
      },
      player: {
        /** 继续播放当前曲目 */
        play: () => control("player.play"),
        /** 暂停当前播放 */
        pause: () => control("player.pause"),
        /** 播放队列下一项 */
        next: () => control("player.next"),
        /** 返回队列上一项 */
        prev: () => control("player.prev"),
        /**
         * 跳转至目标播放位置
         * @param ms - 播放位置，单位为毫秒
         */
        seek: (ms) => control("player.seek", ms),
        /**
         * 更新播放器音量
         * @param v - 范围为零到一的音量值
         */
        setVolume: (v) => control("player.setVolume", v),
        /**
         * 读取实时播放位置
         * @returns 播放位置，单位为毫秒
         */
        getPosition: () => call("player.getPosition"),
        /** 停止播放并释放当前音源 */
        stop: () => call("player.stop"),
        /**
         * 立即播放指定歌曲
         * @param track - 通过公共曲目模型描述的歌曲
         * @returns 实际播放的曲目标识
         */
        playTrack: (track) => call("player.playTrack", track),
        /**
         * 将一组歌曲加入播放队列
         * @param tracks - 按顺序排列的曲目
         * @param pos - 插入队列的位置
         * @returns 实际加入的条数
         */
        addToQueue: (tracks, pos) => call("player.addToQueue", tracks, pos),
        /**
         * 切换循环或随机模式
         * @param mode - 要变更的模式选项
         */
        setPlayMode: (mode) => call("player.setPlayMode", mode),
        /**
         * 获取当前队列的一页
         * @param opts - 请求的偏移和条数
         * @returns 队列快照和当前位置
         */
        getQueue: (opts) => call("player.getQueue", opts),
        /**
         * 获取当前播放状态
         * @returns 播放、时长与设备状态
         */
        getStatus: () => call("player.getStatus"),
        /**
         * 读取正在播放的曲目信息
         * @returns 不含完整歌词的播放快照
         */
        getNowPlaying: () => call("player.getNowPlaying"),
        /**
         * 只允许激活阶段绑定清单声明的事件
         * @param event - 事件名称
         * @param fn - 接收相应快照的回调
         */
        on: (event, fn) => {
          if (requestId !== 0 || !this.spec.manifest.events?.includes(event))
            throw new Error("请在激活时订阅已声明的事件");
          const listeners = this.events.get(event) ?? new Set<EventListener>();
          listeners.add(fn);
          this.events.set(event, listeners);
        },
      },
      log: { debug: log("debug"), info: log("info"), warn: log("warn"), error: log("error") },
      /**
       * 读取当前实例的有效偏好
       * @param key - 声明的设置键
       * @returns 当前值，未声明时为空
       */
      getSetting: <T>(key: string) => this.settings[key] as T | undefined,
      /**
       * 在实例激活期间监听通用设置
       * @param key - 声明的设置键
       * @param fn - 收到新值时调用的函数
       */
      onSettingChange: (key, fn) => {
        if (requestId !== 0 || !this.spec.manifest.settings?.some((field) => field.key === key))
          throw new Error("请在激活时监听已声明的设置");
        const listeners = this.changes.get(key) ?? new Set();
        listeners.add(fn);
        this.changes.set(key, listeners);
      },
    };
  }

  /** 加载一次真实 ESM 入口，并核对作者包的能力与静态清单 */
  async activate(): Promise<void> {
    const url = pathToFileURL(this.spec.entry).href;
    const { default: plugin } = (await import(/* @vite-ignore */ url)) as {
      default: PluginDefinition;
    };
    this.lifetime.signal.throwIfAborted();
    const { manifest } = this.spec;
    // 主进程已验证清单和包摘要，这里仅核对导出，避免在插件进程重复装载校验库
    const actual = describePlugin(plugin, manifest.version, manifest.entry);
    if (!isDeepStrictEqual(actual, manifest))
      throw new PlatformError("invalid", "插件导出与安装清单不一致");
    this.definition = plugin;
    for (const p of plugin.platforms ?? []) this.platforms.set(p.target ?? p.id, p);
    await plugin.activate?.(this.context(0, this.lifetime.signal));
  }

  /**
   * 逐项通知发生变更的设置
   * @param values - 最新的完整设置值
   */
  update(values: Record<string, unknown>): void {
    const previous = this.settings;
    this.settings = values;
    for (const [key, listeners] of this.changes)
      if (values[key] !== previous[key]) {
        for (const listener of listeners) this.notify(listener, values[key]);
      }
  }

  /**
   * 单个订阅异常不影响其他插件
   * @param listener - 当前插件注册的订阅回调
   * @param value - 本次事件或偏好变更
   */
  notify(listener: EventListener, value: unknown): void {
    void Promise.resolve()
      .then(() => listener(value as never))
      .catch(() => {
        if (!this.lifetime.signal.aborted)
          send({ kind: "log", instance: this.id, level: "warn", args: ["插件订阅处理失败"] });
      });
  }

  /** 取消在途操作，销毁插件自行持有的资源 */
  async dispose(): Promise<void> {
    this.lifetime.abort();
    for (const task of this.tasks.values()) task.abort();
    this.events.clear();
    this.changes.clear();
    this.platforms.clear();
    await this.definition?.deactivate?.();
  }

  /**
   * 按请求创建会话副本，完成后由宿主决定是否接受其变更
   * @param msg - 已经绑定实例与可选平台会话的操作
   */
  async invoke(msg: InvokeOperation & { requestId: number }): Promise<void> {
    const { requestId, instance, scope } = msg;
    const ctrl = new AbortController();
    const { signal } = ctrl;
    this.tasks.set(requestId, ctrl);
    let session: SessionChange | undefined;
    let lastUploadProgress = 0;
    try {
      const base = this.context(requestId, signal);
      let data: unknown;
      if (scope && !("credentials" in scope)) {
        const entry = this.platforms.get(scope.id);
        if (!entry?.target) throw new PlatformError("unsupported", "补充插件未提供此能力");
        data = await platformMethod(entry, msg.action)(
          msg.params,
          Object.assign(base, { platformId: scope.id }),
        );
      } else if (scope) {
        const entry = this.platforms.get(scope.id);
        if (!entry?.id) throw new PlatformError("unsupported", "平台未提供此能力");
        const context: PlatformContext = {
          ...base,
          platformId: scope.id,
          settings: {
            /**
             * 读取当前平台声明的有效设置
             * @param key - 平台声明的键
             * @returns 本次生效的覆盖值或默认值
             */
            get: (key) => scope.settings[key],
          },
          session: {
            version: scope.version,
            /**
             * 同一次调用优先读取刚提交的凭据
             * @returns 当前请求可见的凭据快照
             */
            get credentials() {
              return session?.credentials ?? scope.credentials;
            },
            /**
             * 暂存本次会话变更，完成时交由宿主提交
             * @param credentials - 最新的凭据记录
             * @param reason - 本次切换或清除账号的原因
             */
            replace: (credentials, reason) => {
              signal.throwIfAborted();
              session = { credentials: { ...credentials }, reason: reason ?? session?.reason };
            },
          },
          web: {
            /**
             * 在当前平台的独立页面中等待用户登录
             * @param opts - 允许的登录范围与完成条件
             * @returns 通过网页登录得到的候选会话
             */
            login: (opts) => this.remote(requestId, signal, "web.login", [opts]),
            /**
             * 在当前请求持有的页面内执行网页任务
             * @param code - 只依赖网页环境的脚本
             * @returns 可序列化的执行结果
             */
            evaluate: <T>(code: string) =>
              this.remote<T>(requestId, signal, "web.evaluate", [code]),
          },
          /**
           * 传递尚在执行的任务进度
           * @param event - 当前批次数据或上传进度
           */
          emit: (event) => {
            signal.throwIfAborted();
            // 上传流按块读写，仅周期性转交中间进度，起始和结束事件始终送达
            if (event.kind === "upload") {
              const { stage, loaded, total } = event.progress;
              const now = Date.now();
              if (
                stage === "uploading" &&
                loaded > 0 &&
                loaded < total &&
                now - lastUploadProgress < 200
              )
                return;
              lastUploadProgress = now;
            }
            send({ kind: "progress", instance, requestId, event });
          },
        };
        data = await platformMethod(entry, msg.action)(msg.params, context);
      } else {
        if (msg.action !== "menuClick" || !this.definition?.menuClick)
          throw new PlatformError("unsupported", "未提供菜单操作");
        data = await this.definition.menuClick(msg.params as never, base);
      }
      if (!signal.aborted) send({ kind: "result", instance, requestId, data, session });
    } catch (error) {
      if (!signal.aborted)
        send({
          kind: "result",
          instance,
          requestId,
          error: serializePluginError(error),
          session: session?.reason === "expired" ? session : undefined,
        });
    } finally {
      this.tasks.delete(requestId);
      ctrl.abort();
    }
  }
}

/**
 * 区分进程心跳、生命周期以及归属当前实例的调用
 * @param msg - 从父进程收到的消息
 */
const receive = async (msg: WorkerRequest): Promise<void> => {
  if (msg.kind === "proxy") return setPluginProxy(msg.url);
  if (msg.kind === "ping") {
    send({ kind: "pong" });
    return;
  }
  const { instance } = msg;
  if (msg.kind === "activate") {
    const next = new Instance(instance, msg.spec);
    instances.set(instance, next);
    try {
      await next.activate();
      if (instances.get(instance) === next)
        send({ kind: "result", instance, requestId: msg.requestId });
    } catch (error) {
      send({
        kind: "result",
        instance,
        requestId: msg.requestId,
        error: serializePluginError(error),
      });
    }
    return;
  }
  const active = instances.get(instance);
  if (!active) return;
  switch (msg.kind) {
    case "deactivate":
      instances.delete(instance);
      try {
        await active.dispose();
      } finally {
        send({ kind: "result", instance, requestId: msg.requestId });
      }
      break;
    case "cancel":
      active.tasks.get(msg.requestId)?.abort();
      break;
    case "invoke":
      await active.invoke(msg);
      break;
    case "event":
      for (const listener of active.events.get(msg.event) ?? []) active.notify(listener, msg.data);
      break;
    case "settings":
      active.update(msg.values);
      break;
    case "reply":
      active.calls.get(msg.callId)?.(
        msg.error
          ? Object.assign(new Error(msg.error.message), { code: msg.error.code })
          : undefined,
        msg.data,
      );
      break;
  }
};

port.on("message", ({ data }: { data: WorkerRequest }) => {
  void receive(data).catch(() => {
    if ("instance" in data)
      send({ kind: "log", level: "error", instance: data.instance, args: ["插件消息处理失败"] });
  });
});
send({ kind: "ready" });
