import { EventEmitter } from "node:events";
import path from "node:path";
import { app } from "electron";
import type {
  PackageManifest,
  PlatformCapability,
  PlatformDescriptor,
  PlaybackEventKind,
  PluginGrant,
} from "@splayer/sdk";
import type {
  PluginInfo,
  PluginManifest,
  PluginStatus,
  PluginUpdateInfo,
  RegisteredPlatform,
  PlatformSnapshot,
} from "@shared/types/plugin";
import { PluginErrorCodes, RESTART_MAX_ATTEMPTS } from "@shared/defaults/plugin-api";
import { store } from "@main/store";
import { getLocale } from "@main/utils/i18n";
import { pluginLog } from "@main/utils/logger";
import { getNetworkProxyUrl } from "@main/utils/proxy";
import {
  invalidateSession,
  platformSession,
  refreshSessionScope,
} from "@main/services/platformSessions";
import { pluginError, pluginHost, type CallOptions } from "./host-process";
import type { PlatformScope } from "./protocol";
import { packageDir, packageHash, readManifest, removeVersion } from "./loader";
import {
  installation,
  readPackages,
  saveInstallation,
  type Installation,
  type PlatformConflict,
} from "./packages";
import {
  enablePlugin,
  loadGrants,
  platformOptions,
  pluginSettings,
  savePermission,
  savePreference,
} from "./preferences";
import { pluginStorageRelease, shutdownPluginStorage } from "./storage";

/** 已启用表示清单可路由，只有 activation 存在时才占用插件进程 */
export interface PluginRuntime {
  definition: PackageManifest;
  manifest: PluginManifest;
  enabled: boolean;
  status: PluginStatus;
  /** 主动更新其他插件时保留注册身份，异常退出后撤销旧实例 */
  instance: number;
  lifetime: AbortController;
  grants: Map<PluginGrant, AbortController>;
  activation?: Promise<void>;
  /** 版本和摘要属于同一次检查，不能跨次复用 */
  update?: { info: PluginUpdateInfo; hash: string };
}

class PluginRegistry extends EventEmitter {
  private readonly runtimes = new Map<string, PluginRuntime>();
  private platforms = new Map<string, { runtime: number; entry: RegisteredPlatform }>();
  private revision = 0;
  private seq = 0;
  private crashes = 0;
  private edits = Promise.resolve();
  private restarting?: Promise<void>;
  closing = false;
  private recovering?: NodeJS.Timeout;

  /**
   * 将版本回退与用户发起的安装、启停和卸载按顺序提交，失败不影响下一次操作
   * @param operation - 修改安装目录或平台归属的操作
   * @returns 本次操作的结果
   */
  modify<T>(operation: () => Promise<T>): Promise<T> {
    const result = this.edits.then(() => {
      if (this.closing) throw new Error("应用正在退出");
      return operation();
    });
    this.edits = result.then(
      () => {},
      () => {},
    );
    return result;
  }

  /** 启动时恢复安装记录和清单，只激活声明了事件订阅的插件 */
  async init(): Promise<void> {
    pluginHost.onCrash = () => this.handleCrash();
    pluginHost.onStable = () => {
      this.crashes = 0;
    };
    for (const [id, definition] of await readPackages()) {
      const record = installation(id)!;
      const enabled = store.get("plugins.enabled")[id] !== false;
      const rt = this.register(definition, record, enabled);
      this.runtimes.set(id, rt);
    }
    this.publish();
    this.activateSubscribers();
  }

  /**
   * 只确认当前有其他提供方的平台，正常更新不重新抢占已有声明
   * @param manifest - 将要启用或安装的清单
   * @param previous - 同一插件更新前的清单
   * @returns 本次需要确认切换的平台
   */
  conflicts(manifest: PackageManifest, previous?: PackageManifest): PlatformConflict[] {
    const conflicts: PlatformConflict[] = [];
    for (const platform of manifest.platforms) {
      if ("target" in platform) continue;
      const owner = this.platform(platform.id);
      if (!owner || owner.pluginId === manifest.id) continue;
      if (previous?.platforms.some((item) => "id" in item && item.id === platform.id)) continue;
      conflicts.push({ platform: owner, provider: this.require(owner.pluginId).definition });
    }
    return conflicts;
  }

  /**
   * 注册代次与进程代次互相独立，停用后重新启用也不能复用旧回调
   * @param definition - 已验证的静态描述
   * @param record - 本地安装版本及来源信息
   * @param enabled - 是否允许当前运行期间路由调用
   * @returns 未执行入口的新插件实例
   */
  private register(
    definition: PackageManifest,
    record: Installation,
    enabled: boolean,
  ): PluginRuntime {
    const { installedAt, updatedAt, hash, installSource } = record;
    return {
      definition,
      manifest: { ...definition, installedAt, updatedAt, hash, installSource },
      enabled,
      status: enabled ? { state: "ready" } : { state: "disabled" },
      instance: ++this.seq,
      lifetime: new AbortController(),
      grants: loadGrants(definition),
    };
  }

  /**
   * 快照只含 UI 需要的描述，不包含处理器、入口路径和凭据
   * @returns 带版本号的当前平台目录
   */
  snapshot(): PlatformSnapshot {
    return {
      revision: this.revision,
      platforms: Array.from(this.platforms.values(), ({ entry }) => entry),
    };
  }

  /**
   * 取得活动提供方，已保存的离线来源不能参与路由
   * @param id - 资源原有的平台 ID
   * @returns 启用中的平台描述，缺失时返回空
   */
  platform(id: string): RegisteredPlatform | undefined {
    return this.platforms.get(id)?.entry;
  }

  /**
   * 按平台选择已启用的提供方，未发生冲突时沿用清单顺序
   * @param active - 当前可用的插件
   * @returns 以平台 ID 为键的唯一主提供方
   */
  private selectPlatforms(active: PluginRuntime[]) {
    const orders = store.get("plugins.platformProviders");
    const owners = new Map<string, { runtime: PluginRuntime; platform: PlatformDescriptor }>();
    for (const runtime of active) {
      const { id, platforms } = runtime.definition;
      for (const platform of platforms) {
        if ("target" in platform) continue;
        const current = owners.get(platform.id)?.runtime.definition.id;
        if (current && orders[platform.id]?.find((key) => key === current || key === id) !== id)
          continue;
        owners.set(platform.id, { runtime, platform });
      }
    }
    return owners;
  }

  /**
   * 仅在插件可用性或归属变化时重建目录
   * @param rt - 需要同时通知管理页的插件
   */
  private publish(rt?: PluginRuntime): void {
    const active = [...this.runtimes.values()].filter(
      (entry) => entry.enabled && entry.status.state === "ready",
    );
    const owners = this.selectPlatforms(active);
    const previous = this.platforms;
    this.platforms = new Map();
    for (const [id, { runtime, entry }] of previous) {
      if (owners.get(id)?.runtime.instance !== runtime)
        invalidateSession(platformSession(entry.pluginId, id));
    }
    for (const [id, { runtime, platform }] of owners) {
      const pluginId = runtime.definition.id;
      const session = platformSession(pluginId, id);
      const old = previous.get(id);
      // 同一个插件恢复接管时也要分配新代次，其他平台的在途请求继续有效
      const instance = old?.runtime === runtime.instance ? old.entry.instance : ++this.seq;
      this.platforms.set(id, {
        runtime: runtime.instance,
        entry: {
          ...platform,
          extensions: [],
          pluginId,
          instance,
          options: platformOptions(pluginId, platform),
          /**
           * 读取最新登录状态，登录变化无需重建平台目录
           * @returns 当前是否存在登录会话
           */
          get hasSession() {
            return session.signedIn;
          },
        },
      });
    }
    // 主平台就绪后再挂接补充能力，允许补充插件先安装
    for (const { definition, instance } of active) {
      for (const entry of definition.platforms) {
        if (!("target" in entry)) continue;
        const { target, ...attributes } = entry;
        this.platform(target)?.extensions.push({
          ...attributes,
          pluginId: definition.id,
          name: definition.name,
          instance,
        });
      }
    }
    this.notifyPlatforms();
    this.emit("playbackActivityChange", this.hasPlaybackSubscribers());
    if (rt) this.emit("status", this.infoOf(rt));
  }

  /** 发布新版本的目录快照，设置变化无需重新选择平台提供方 */
  private notifyPlatforms(): void {
    this.revision++;
    this.emit("platforms", this.snapshot());
  }

  /**
   * 管理页状态和运行时实例分离
   * @param rt - 当前插件实例
   * @returns 可以提供给管理页的安装及设置数据
   */
  infoOf(rt: PluginRuntime): PluginInfo {
    return {
      instance: rt.instance,
      manifest: rt.manifest,
      enabled: rt.enabled,
      status: rt.status,
      permissions: Object.fromEntries(rt.definition.grant.map((key) => [key, rt.grants.has(key)])),
      settingsValues: pluginSettings(rt.definition),
      updateInfo: rt.update?.info,
    };
  }

  /**
   * 按安装顺序返回清单
   * @returns 已安装插件的当前状态
   */
  listInfo(): PluginInfo[] {
    return [...this.runtimes.values()].map((rt) => this.infoOf(rt));
  }

  /**
   * 根据插件 ID 读取实例
   * @param id - 安装时确认的插件标识
   * @returns 对应的插件实例，未安装时为空
   */
  getRuntime(id: string): PluginRuntime | undefined {
    return this.runtimes.get(id);
  }

  /**
   * 只允许修改还在安装记录中的插件
   * @param id - 要查询或修改的插件标识
   * @returns 已确认存在的插件实例
   */
  require(id: string): PluginRuntime {
    const rt = this.runtimes.get(id);
    if (!rt || this.closing) throw pluginError(PluginErrorCodes.NOT_FOUND, "插件不可用");
    return rt;
  }

  /**
   * 撤销权限时中止旧调用，重新授权不能恢复已取消的请求
   * @param id - 所属插件
   * @param grant - 目标宿主权限
   * @param enabled - 是否允许此项操作
   */
  setPermission(id: string, grant: PluginGrant, enabled: boolean): void {
    const rt = this.require(id);
    if (!rt.definition.grant.includes(grant) || typeof enabled !== "boolean")
      throw new Error("无效的插件权限");
    if (rt.grants.has(grant) === enabled) return;
    savePermission(id, grant, enabled);
    if (enabled) rt.grants.set(grant, new AbortController());
    else {
      rt.grants
        .get(grant)
        ?.abort(pluginError(PluginErrorCodes.PERMISSION_DENIED, "插件权限已撤销"));
      rt.grants.delete(grant);
    }
    this.emit("status", this.infoOf(rt));
  }

  /**
   * 热更新通用插件偏好，不激活尚未使用的插件
   * @param id - 插件标识
   * @param key - 通用设置项的键
   * @param value - 已编辑的设置值
   */
  setSetting(id: string, key: string, value: unknown): void {
    const rt = this.require(id);
    if (!savePreference(rt.definition, key, value)) return;
    const info = this.infoOf(rt);
    if (rt.activation)
      pluginHost.send({
        kind: "settings",
        instance: rt.instance,
        values: info.settingsValues,
      });
    this.emit("status", info);
  }

  /**
   * 只在登录环境相关的设置发生变化时撤销会话中的在途操作
   * @param platformId - 提供该设置的在线平台
   * @param key - 平台设置项的键
   * @param value - 新的覆盖值，空值表示重置
   */
  setPlatformSetting(platformId: string, key: string, value: unknown): void {
    const platform = this.platform(platformId);
    if (!platform) throw new Error("平台已停用");
    const rt = this.require(platform.pluginId);
    const field = savePreference(rt.definition, key, value, platform);
    if (!field) return;
    platform.options = platformOptions(platform.pluginId, platform);
    this.notifyPlatforms();
    if ("sessionScoped" in field && field.sessionScoped)
      refreshSessionScope(platform.pluginId, platformId);
  }

  /**
   * 并发首次调用复用同一次摘要校验、导入和激活
   * @param rt - 等待加载的插件实例
   */
  private activate(rt: PluginRuntime): Promise<void> {
    if (rt.activation) return rt.activation;
    const { instance, lifetime, definition, manifest } = rt;
    const { id } = definition;
    const signal = lifetime.signal;
    /** 在校验文件摘要后装载入口，首次成功再回收旧版本 */
    const start = async () => {
      const dir = packageDir(manifest.hash);
      if ((await packageHash(dir)) !== manifest.hash) throw new Error("插件内容与安装记录不符");
      signal.throwIfAborted();
      const { dispatchHostCall } = await import("./host");
      signal.throwIfAborted();
      await pluginHost.activate(
        instance,
        {
          id,
          signal,
          /**
           * 按当前实例和权限分发宿主服务
           * @param call - 插件发起的请求
           * @param active - 当前调用的取消信号
           * @param platform - 宿主绑定的平台标识
           * @returns 宿主服务的结果
           */
          dispatch: (call, active, platform) =>
            dispatchHostCall(definition, rt.grants, call, active, platform),
        },
        {
          entry: path.join(dir, definition.entry),
          manifest: definition,
          settings: pluginSettings(definition),
          locale: getLocale(),
          appVersion: app.getVersion(),
          proxy: getNetworkProxyUrl() ?? undefined,
        },
      );
      signal.throwIfAborted();
      const record = installation(id);
      if (record?.previous) {
        const { previous, ...current } = record;
        saveInstallation(definition, current);
        void removeVersion(previous.hash).catch(() => pluginLog.warn("旧插件版本清理失败", id));
      }
      if (definition.events?.length) this.emit("playbackSubscriberReady", id);
    };
    rt.activation = start().catch(async (error) => {
      if (!signal.aborted) {
        rt.status = {
          state: "error",
          error: { code: PluginErrorCodes.SCRIPT_ERROR, message: (error as Error).message },
        };
        this.publish(rt);
        await this.stop(rt);
        const record = installation(id);
        const previous = record?.previous;
        if (previous && rt.enabled && !this.closing) {
          const old = await readManifest(packageDir(previous.hash));
          await this.modify(async () => {
            // 读取清单期间，用户可能已经停用、卸载或重新安装了同名包
            if (!rt.enabled || this.runtimes.get(id) !== rt || installation(id) !== record) return;
            if (old.id !== id) throw new Error("回退版本身份不匹配");
            saveInstallation(old, previous);
            this.attach(old, previous, rt.enabled);
            await removeVersion(manifest.hash);
          });
        }
      }
      throw error;
    });
    return rt.activation;
  }

  /**
   * 所有平台、音源和菜单使用同一条执行路径，完成后再次核对实例
   * @param rt - 当前已启用的插件实例
   * @param action - 清单中已声明的操作
   * @param params - 不含宿主凭据的业务参数
   * @param timeout - 宿主等待的毫秒数，undefined 表示只等待结果或取消
   * @param options - 本次请求的取消信号和回调
   * @param scope - 本次调用的平台标识，主平台另附自己的会话与设置
   * @returns 插件进程返回的待校验业务结果
   */
  async invoke(
    rt: PluginRuntime,
    action: PlatformCapability | "menuClick",
    params: unknown,
    timeout: number | undefined,
    options: CallOptions = {},
    scope?: PlatformScope,
  ): Promise<unknown> {
    // 共享进程交接期间先等旧实例退出，避免新调用加载到即将释放的进程
    if (this.restarting) await this.restarting;
    const { instance, lifetime } = rt;
    if (
      !rt.enabled ||
      rt.status.state !== "ready" ||
      this.runtimes.get(rt.manifest.id) !== rt ||
      lifetime.signal.aborted ||
      this.closing
    )
      throw pluginError(PluginErrorCodes.NOT_READY, "插件未启用");
    options.signal?.throwIfAborted();
    const start = performance.now();
    const activation = this.activate(rt);
    if (options.signal) {
      const signal = options.signal;
      await new Promise<void>((resolve, reject) => {
        /** 首次激活尚未完成时立即结束已取消的调用 */
        const abort = () => reject(pluginError(PluginErrorCodes.CANCELLED, "调用已取消"));
        signal.addEventListener("abort", abort, { once: true });
        activation.then(resolve, reject).finally(() => signal.removeEventListener("abort", abort));
      });
    } else await activation;
    lifetime.signal.throwIfAborted();
    const ready = performance.now();
    try {
      const result = await pluginHost.request(
        {
          kind: "invoke",
          instance,
          action,
          params,
          scope,
          proxy: getNetworkProxyUrl() ?? undefined,
        },
        timeout,
        options,
      );
      lifetime.signal.throwIfAborted();
      return result;
    } finally {
      if (!app.isPackaged)
        pluginLog.debug(
          rt.manifest.id,
          action,
          "ready",
          Math.round(ready - start),
          "ms",
          "call",
          Math.round(performance.now() - ready),
          "ms",
        );
    }
  }

  /**
   * 清理待处理请求、插件存储缓存和网页引用
   * @param rt - 需要撤销的插件实例
   */
  private async stop(rt: PluginRuntime): Promise<void> {
    rt.lifetime.abort();
    await pluginHost.deactivate(rt.instance);
    rt.activation = undefined;
    await pluginStorageRelease(rt.manifest.id);
  }

  /** 释放旧版 ESM 缓存，未更新的插件只需重新激活，保留其账号和播放上下文 */
  private async restart(): Promise<void> {
    const active = [...this.runtimes.values()].filter((rt) => rt.activation);
    await Promise.all(active.map((rt) => this.stop(rt)));
    pluginHost.reset();
    for (const rt of active) rt.lifetime = new AbortController();
  }

  /** 退出后不重放在途业务，连续失败时撤销入口，允许用户逐个恢复 */
  private handleCrash(): void {
    if (this.closing) return;
    this.crashes++;
    for (const rt of this.runtimes.values()) {
      if (!rt.activation) continue;
      rt.lifetime.abort();
      rt.activation = undefined;
      rt.instance = ++this.seq;
      rt.lifetime = new AbortController();
      if (this.crashes > RESTART_MAX_ATTEMPTS) {
        rt.status = {
          state: "error",
          error: { code: PluginErrorCodes.WORKER_CRASHED, message: "插件进程连续退出" },
        };
        rt.enabled = false;
      }
      this.emit("status", this.infoOf(rt));
    }
    this.publish();
    clearTimeout(this.recovering);
    if (this.crashes <= RESTART_MAX_ATTEMPTS)
      this.recovering = setTimeout(() => this.activateSubscribers(), 1000 * this.crashes);
  }
  /**
   * 原子公布安装结果，以一次快照替换旧平台描述
   * @param manifest - 安装后经过校验的清单
   * @param record - 当前使用的代码版本
   * @param enabled - 用户保存的启用偏好
   * @param approved - 用户已确认切换的平台
   * @returns 管理页可读取的插件信息
   */
  attach(
    manifest: PackageManifest,
    record: Installation,
    enabled: boolean,
    approved: PlatformConflict[] = [],
  ): PluginInfo {
    if (enabled) enablePlugin(manifest.id, approved);
    const rt = this.register(manifest, record, enabled);
    this.crashes = 0;
    this.runtimes.set(manifest.id, rt);
    this.publish(rt);
    this.activateSubscribers();
    return this.infoOf(rt);
  }

  /**
   * 先撤销当前提供方，升级期间暂缓向共享进程分发新请求
   * @param rt - 即将停用或被替换的实例
   * @param replacing - 是否需要释放同一入口的 ESM 模块缓存
   */
  async detach(rt: PluginRuntime, replacing = false): Promise<void> {
    if (replacing && rt.activation && pluginHost.busy())
      throw new Error("插件仍在处理请求，请等待任务完成后更新");
    rt.enabled = false;
    rt.status = { state: "disabled" };
    this.emit("status", this.infoOf(rt));
    if (!replacing) {
      this.publish();
      return this.stop(rt);
    }
    if (!rt.activation) return;
    this.restarting = this.restart().finally(() => {
      this.restarting = undefined;
    });
    await this.restarting;
  }

  /**
   * 移除已卸载或尚未完成身份切换的插件，撤销界面上的旧平台入口
   * @param id - 已停止服务的插件标识
   */
  forget(id: string): void {
    if (!this.runtimes.delete(id)) return;
    // 正常卸载时已通知界面，只有换包中断时还需要撤回旧快照
    if (installation(id)?.resetData) this.publish();
    this.emit("status", { removed: id });
  }

  /**
   * 仅同步管理页的候选更新信息，保持平台注册代次不变
   * @param rt - 已完成更新检查的插件
   * @returns 更新后的管理信息
   */
  updateInfo(rt: PluginRuntime): PluginInfo {
    const info = this.infoOf(rt);
    this.emit("status", info);
    return info;
  }

  /** 仅为显式声明了事件的订阅者激活进程 */
  private activateSubscribers(): void {
    if (this.closing || this.restarting) return;
    for (const rt of this.runtimes.values()) {
      if (rt.enabled && rt.status.state === "ready" && rt.definition.events?.length)
        void this.activate(rt).catch(() => pluginLog.warn("插件订阅不可用", rt.manifest.id));
    }
  }

  /**
   * 零订阅时不保持歌词和进度桥
   * @returns 是否需要监听播放器状态
   */
  hasPlaybackSubscribers(): boolean {
    return [...this.runtimes.values()].some(
      (rt) => rt.enabled && rt.status.state === "ready" && rt.definition.events?.length,
    );
  }

  /**
   * 按声明路由低频播放事件
   * @param event - 本次播放事件名
   * @param data - 与该事件对应的快照
   */
  broadcastPlaybackEvent(event: PlaybackEventKind, data: unknown): void {
    for (const id of this.runtimes.keys()) this.sendPlaybackEventTo(id, event, data);
  }

  /**
   * 只向实际订阅者补发当前快照
   * @param id - 目标插件标识
   * @param event - 已声明的播放事件
   * @param data - 该事件的最新状态
   */
  sendPlaybackEventTo(id: string, event: PlaybackEventKind, data: unknown): void {
    const rt = this.runtimes.get(id);
    if (
      !rt?.enabled ||
      !rt.activation ||
      !rt.definition.events?.includes(event) ||
      rt.lifetime.signal.aborted
    )
      return;
    pluginHost.send({ kind: "event", instance: rt.instance, event, data });
  }

  /** 应用退出时先撤销任务和订阅，再释放共享进程 */
  async shutdown(): Promise<void> {
    this.closing = true;
    clearTimeout(this.recovering);
    await Promise.allSettled([...this.runtimes.values()].map((rt) => this.stop(rt)));
    pluginHost.reset();
    this.platforms.clear();
    this.runtimes.clear();
    await shutdownPluginStorage();
  }
}

export const pluginRegistry = new PluginRegistry();
