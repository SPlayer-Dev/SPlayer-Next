import path from "node:path";
import type { PackageManifest } from "@splayer/sdk";
import semver from "semver";
import type {
  MarketPlugin,
  PluginInfo,
  PluginManifest,
  PluginActionResult,
} from "@shared/types/plugin";
import { store } from "@main/store";
import { pluginLog } from "@main/utils/logger";
import { dropPluginSessions } from "@main/services/platformSessions";
import { removeVersion, withPackage } from "./loader";
import {
  type PlatformConflict,
  installation,
  resetInstallationData,
  saveInstallation,
  type Installation,
} from "./packages";
import { fetchMarket } from "./market";
import { fetchPackage } from "./net";
import { forgetPreferences } from "./preferences";
import { pluginStorageDrop } from "./storage";
import { pluginRegistry, type PluginRuntime } from "./registry";

/**
 * 只有本次操作与用户看到的包和平台归属完全一致时才接受确认
 * @param manifest - 待安装或启用的插件清单
 * @param hash - 候选包摘要
 * @param conflicts - 会被接管的平台
 * @param resetData - 是否会删除旧数据
 * @param confirmed - 前端已确认的变更快照
 * @returns 需要用户作出选择时返回变更详情
 */
const checkChanges = (
  manifest: PackageManifest,
  hash: string,
  conflicts: PlatformConflict[],
  resetData: boolean,
  confirmed?: string,
): PluginActionResult | undefined => {
  if (!confirmed && !resetData && !conflicts.length) return;
  const snapshot = JSON.stringify([
    hash,
    installation(manifest.id)?.hash,
    resetData,
    conflicts.map(({ platform, provider }) => [platform.id, provider.id, provider.version]),
  ]);
  if (confirmed) {
    if (confirmed !== snapshot) throw new Error("插件或平台归属已变化，请重新操作");
    return;
  }
  return {
    ok: false,
    confirmation: {
      snapshot,
      name: manifest.name,
      resetData,
      conflicts: conflicts.map(({ platform, provider }) => ({
        platform: platform.name,
        provider: provider.name,
      })),
    },
  };
};

/** 仅负责用户发起的安装、启停、更新和卸载，运行时分发由插件目录负责 */
class PluginManager {
  /**
   * 校验后切换版本，只有作者和渠道未变的更新才允许回退
   * @param source - 发行包路径或已下载的包内容
   * @param channel - 发行包安装渠道
   * @param confirmed - 已确认的变更快照
   * @param expected - 市场安装或更新时必须匹配的身份与摘要
   * @returns 安装结果或需要确认的变更
   */
  private installPackage(
    source: string | Buffer,
    channel: PluginManifest["installSource"],
    confirmed?: string,
    expected?: { id: string; version: string; hash?: string },
  ): Promise<PluginActionResult> {
    return pluginRegistry.modify(() =>
      withPackage(source, async (candidate, commit) => {
        const { manifest, hash } = candidate;
        const { id } = manifest;
        if (
          expected &&
          (id !== expected.id ||
            expected.version !== manifest.version ||
            (expected.hash && expected.hash !== hash))
        )
          throw new Error("候选包内容已变更，请重新检查");
        const old = pluginRegistry.getRuntime(id);
        const identityChanged = old
          ? old.manifest.author !== manifest.author || old.manifest.installSource !== channel
          : !!installation(id);
        const enabled = store.get("plugins.enabled")[id] !== false;
        const conflicts = enabled
          ? pluginRegistry.conflicts(manifest, identityChanged ? undefined : old?.definition)
          : [];
        const pending = checkChanges(manifest, hash, conflicts, identityChanged, confirmed);
        if (pending) return pending;
        if (pluginRegistry.closing) throw new Error("应用正在退出");
        if (expected?.hash && old?.update?.hash !== expected.hash)
          throw new Error("更新信息已变化，请重新检查");
        await commit();
        const record = installation(id);
        if (record?.hash === hash && old && old.status.state !== "error" && !identityChanged)
          return { ok: true, id };
        const fallback = record?.previous ?? record;
        const previous = old && !identityChanged && fallback?.hash !== hash ? fallback : undefined;
        const next: Installation = {
          hash,
          installSource: channel,
          installedAt: record?.installedAt ?? Date.now(),
          updatedAt: old ? Date.now() : undefined,
          previous,
          resetData: identityChanged || undefined,
        };
        try {
          if (old) await pluginRegistry.detach(old, true);
          else if (!record) await dropPluginSessions(id);
          // 写盘失败时旧包仍拥有完整的数据，不能在这里提前清除
          saveInstallation(manifest, next);
        } catch (error) {
          if (record && old && !old.enabled && enabled && !pluginRegistry.closing)
            pluginRegistry.attach(old.definition, record, true);
          // 候选目录清理失败也不能阻止旧版恢复，回退版本仍须保留
          if (hash !== record?.hash && hash !== record?.previous?.hash)
            await removeVersion(hash).catch(() => pluginLog.warn("候选插件版本清理失败", id));
          throw error;
        }
        if (identityChanged) {
          try {
            await resetInstallationData(manifest, next);
          } catch (error) {
            pluginRegistry.forget(id);
            throw error;
          }
        }
        pluginRegistry.attach(manifest, next, enabled, conflicts);
        for (const unused of [record?.hash, record?.previous?.hash]) {
          if (unused && unused !== hash && unused !== previous?.hash)
            await removeVersion(unused).catch(() => pluginLog.warn("旧插件版本清理失败", id));
        }
        return { ok: true, id };
      }),
    );
  }

  /**
   * 安装用户选择的本地发行包
   * @param file - 用户明确选择的绝对路径
   * @param confirmed - 已确认的变更快照
   * @returns 操作结果或需要确认的变更
   */
  async install(file: string, confirmed?: string): Promise<PluginActionResult> {
    if (typeof file !== "string" || !path.isAbsolute(file)) throw new Error("请选择本地插件包");
    return this.installPackage(file, "manual", confirmed);
  }

  /**
   * URL 安装与本地安装执行同样的包校验
   * @param url - 用户提供的发行包地址
   * @param confirmed - 已确认的变更快照
   * @returns 操作结果或需要确认的变更
   */
  async installFromUrl(url: string, confirmed?: string): Promise<PluginActionResult> {
    return this.installPackage(await fetchPackage(url), "manual", confirmed);
  }

  /**
   * 市场仅提供索引，不接受渲染端指定的任意下载地址
   * @param id - 市场中的插件标识
   * @param version - 用户选定的版本
   * @param confirmed - 已确认的变更快照
   * @returns 操作结果或需要确认的变更
   */
  async installFromMarket(
    id: string,
    version: string,
    confirmed?: string,
  ): Promise<PluginActionResult> {
    const entry = (await fetchMarket()).find((item) => item.id === id);
    if (!entry || entry.version !== version) throw new Error("市场版本已变化，请刷新");
    return this.installPackage(await fetchPackage(entry.updateUrl, "error"), "market", confirmed, {
      id,
      version,
    });
  }

  /**
   * 更新检查只读取候选包的静态数据，绑定内容摘要，不触发激活
   * @param id - 要查询的插件标识
   * @param index - 批量检查时复用同一次市场索引
   * @returns 更新检查状态与可展示的候选版本
   */
  async checkUpdate(
    id: string,
    index?: MarketPlugin[],
  ): Promise<{ ok: boolean; hasUpdate: boolean; plugin: PluginInfo }> {
    const rt = pluginRegistry.require(id);
    const market = rt.manifest.installSource === "market";
    const entry = market
      ? (index ?? (await fetchMarket())).find((item) => item.id === id)
      : undefined;
    const url = market ? entry?.updateUrl : rt.manifest.updateUrl;
    let update: PluginRuntime["update"];
    if (url && (!entry || semver.gt(entry.version, rt.manifest.version))) {
      await withPackage(
        await fetchPackage(url, market ? "error" : "follow"),
        async ({ manifest, hash }) => {
          if (manifest.id !== id || (entry && manifest.version !== entry.version))
            throw new Error("更新包身份或版本不匹配");
          if (semver.gt(manifest.version, rt.manifest.version)) {
            update = {
              hash,
              info: {
                version: manifest.version,
                log: manifest.changelog,
                updateUrl: url,
                updatedAt: Date.now(),
              },
            };
          }
        },
      );
    }
    if (pluginRegistry.getRuntime(id) !== rt) throw new Error("插件已变化");
    rt.update = update;
    const plugin = pluginRegistry.updateInfo(rt);
    return { ok: true, hasUpdate: !!update, plugin };
  }

  /** 后台检查串行进行，避免同时持有多个发行包 */
  async checkAllUpdates(): Promise<void> {
    const installed = pluginRegistry
      .listInfo()
      .filter((item) => item.enabled && item.manifest.installSource === "market");
    if (!installed.length || pluginRegistry.closing) return;
    const index = await fetchMarket().catch(() => {
      pluginLog.warn("插件市场索引读取失败");
    });
    if (!index) return;
    for (const {
      manifest: { id },
    } of installed) {
      if (pluginRegistry.closing) return;
      await this.checkUpdate(id, index).catch(() => pluginLog.warn("插件更新检查失败", id));
    }
  }

  /**
   * 只安装与已检查版本摘要一致的更新
   * @param id - 已经检查更新的插件标识
   * @param confirmed - 已确认的变更快照
   * @returns 操作结果或需要确认的变更
   */
  async applyUpdate(id: string, confirmed?: string): Promise<PluginActionResult> {
    const rt = pluginRegistry.require(id);
    const update = rt.update;
    if (!update) throw new Error("请先检查更新");
    const { version, updateUrl } = update.info;
    const source = rt.manifest.installSource;
    if (source === "market") {
      const current = (await fetchMarket()).find((item) => item.id === id);
      if (current?.version !== version || current.updateUrl !== updateUrl)
        throw new Error("市场版本已变化，请重新检查");
    }
    const bytes = await fetchPackage(updateUrl, source === "market" ? "error" : "follow");
    if (pluginRegistry.getRuntime(id) !== rt || rt.update !== update)
      throw new Error("更新信息已变化，请重新检查");
    return this.installPackage(bytes, source, confirmed, { id, version, hash: update.hash });
  }

  /**
   * 停用时先撤销分发，再释放对应实例
   * @param id - 目标插件标识
   * @param enabled - 是否接受新请求
   * @param confirmed - 已确认的变更快照
   */
  async setEnabled(id: string, enabled: boolean, confirmed?: string): Promise<PluginActionResult> {
    return pluginRegistry.modify(async () => {
      const rt = pluginRegistry.require(id);
      if (typeof enabled !== "boolean") throw new Error("无效的启用状态");
      if (rt.enabled === enabled && rt.status.state !== "error") return { ok: true, id };
      if (enabled) {
        const conflicts = pluginRegistry.conflicts(rt.definition);
        const pending = checkChanges(rt.manifest, rt.manifest.hash, conflicts, false, confirmed);
        if (pending) return pending;
        if (pluginRegistry.closing) throw new Error("应用正在退出");
        pluginRegistry.attach(rt.definition, installation(id)!, true, conflicts);
      } else {
        store.setAndFlush("plugins.enabled", { ...store.get("plugins.enabled"), [id]: false });
        await pluginRegistry.detach(rt);
      }
      return { ok: true, id };
    });
  }

  /**
   * 卸载始终移除凭据，不影响用户保存的歌单、队列和本地文件
   * @param id - 待卸载的插件标识
   * @param keepData - 是否保留插件普通数据与偏好
   */
  async uninstall(id: string, keepData = false): Promise<void> {
    await pluginRegistry.modify(async () => {
      const rt = pluginRegistry.require(id);
      const record = installation(id)!;
      await pluginRegistry.detach(rt);
      await dropPluginSessions(id);
      if (!keepData) await pluginStorageDrop(id);
      forgetPreferences(id, { keepData });
      saveInstallation(rt.definition);
      pluginRegistry.forget(id);
      await removeVersion(record.hash);
      if (record.previous) await removeVersion(record.previous.hash);
    });
  }
}

export const pluginManager = new PluginManager();
