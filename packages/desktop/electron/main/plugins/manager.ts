import { lstat } from "node:fs/promises";
import path from "node:path";
import { app } from "electron";
import semver from "semver";
import type { MarketPlugin, PluginInfo, PluginManifest } from "@shared/types/plugin";
import { store } from "@main/store";
import { pluginLog } from "@main/utils/logger";
import { dropPluginSessions } from "@main/services/platformSessions";
import { removeVersion, withPackage } from "./loader";
import {
  confirmPackage,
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

/** 仅负责用户发起的安装、启停、更新和卸载，运行时分发由插件目录负责 */
class PluginManager {
  /**
   * 确认后切换版本，只有作者和渠道未变的更新才允许回退
   * @param source - 构建目录、发行包路径或已下载的包内容
   * @param channel - 发行包安装渠道
   * @param origin - 向用户展示的来源
   * @param expected - 市场版本、更新或重载时必须匹配的身份与摘要
   * @param reload - 是否由用户请求重新加载开发目录
   * @returns 切换完成后的插件信息
   */
  private installPackage(
    source: string | Buffer,
    channel: PluginManifest["installSource"],
    origin: string,
    expected?: { id: string; version?: string; hash?: string },
    reload = false,
  ): Promise<PluginInfo> {
    return pluginRegistry.modify(() =>
      withPackage(source, async (candidate, commit) => {
        const { manifest, hash } = candidate;
        const { id } = manifest;
        if (
          expected &&
          (id !== expected.id ||
            (expected.version && expected.version !== manifest.version) ||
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
        if (
          conflicts.length ||
          !reload ||
          identityChanged ||
          old?.manifest.grant.some((grant) => !manifest.grant.includes(grant)) ||
          manifest.grant.some((grant) => !old?.manifest.grant.includes(grant))
        ) {
          const accepted = await confirmPackage(manifest, conflicts, {
            source: origin,
            hash,
            identityChanged,
            old: old?.manifest,
          });
          if (!accepted) throw Object.assign(new Error("已取消安装"), { code: "CANCELLED" });
        }
        if (pluginRegistry.closing) throw new Error("应用正在退出");
        if (pluginRegistry.getRuntime(id) !== old)
          throw new Error("已安装版本发生变化，请重新确认");
        if (expected?.hash && old?.update?.hash !== expected.hash)
          throw new Error("更新信息已变化，请重新检查");
        await commit();
        const record = installation(id);
        if (
          record?.hash === hash &&
          old &&
          old.status.state !== "error" &&
          !reload &&
          !identityChanged
        )
          return pluginRegistry.infoOf(old);
        const fallback = record?.previous ?? record;
        const previous = old && !identityChanged && fallback?.hash !== hash ? fallback : undefined;
        const next: Installation = {
          hash,
          installSource: channel,
          installedAt: record?.installedAt ?? Date.now(),
          updatedAt: old ? Date.now() : undefined,
          directory: channel === "development" ? origin : undefined,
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
        const info = pluginRegistry.attach(manifest, next, enabled, conflicts);
        for (const unused of [record?.hash, record?.previous?.hash]) {
          if (unused && unused !== hash && unused !== previous?.hash)
            await removeVersion(unused).catch(() => pluginLog.warn("旧插件版本清理失败", id));
        }
        return info;
      }),
    );
  }

  /**
   * 发行版只接受归档，开发模式允许明确选择本地构建目录
   * @param file - 用户明确选择的绝对路径
   * @returns 已安装的插件信息
   */
  async install(file: string): Promise<PluginInfo> {
    if (typeof file !== "string" || !path.isAbsolute(file)) throw new Error("请选择本地插件包");
    const directory = (await lstat(file)).isDirectory();
    if (directory && app.isPackaged) throw new Error("发行版不加载开发目录");
    return this.installPackage(file, directory ? "development" : "manual", file);
  }

  /**
   * 从已确认的开发目录重载，不能变更原包 ID
   * @param id - 当前开发目录对应的插件标识
   * @returns 重新安装后的开发包信息
   */
  async reload(id: string): Promise<PluginInfo> {
    const folder = installation(id)?.directory;
    if (app.isPackaged || !folder) throw new Error("当前插件不支持开发重载");
    return this.installPackage(folder, "development", folder, { id }, true);
  }

  /**
   * URL 安装与本地安装执行同样的包校验和信任确认
   * @param url - 用户提供的发行包地址
   * @returns 已确认的安装结果
   */
  async installFromUrl(url: string): Promise<PluginInfo> {
    return this.installPackage(await fetchPackage(url), "manual", url);
  }

  /**
   * 市场仅提供索引，不接受渲染端指定的任意下载地址
   * @param id - 市场中的插件标识
   * @param version - 用户选定的版本
   * @returns 已安装的插件信息
   */
  async installFromMarket(id: string, version: string): Promise<PluginInfo> {
    const entry = (await fetchMarket()).find((item) => item.id === id);
    if (!entry || entry.version !== version) throw new Error("市场版本已变化，请刷新");
    return this.installPackage(
      await fetchPackage(entry.updateUrl, "error"),
      "market",
      entry.updateUrl,
      { id, version },
    );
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
    if (
      url &&
      rt.manifest.installSource !== "development" &&
      (!entry || semver.gt(entry.version, rt.manifest.version))
    ) {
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
   * @returns 升级后的插件信息
   */
  async applyUpdate(id: string): Promise<PluginInfo> {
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
    return this.installPackage(bytes, source, updateUrl, { id, version, hash: update.hash });
  }

  /**
   * 停用时先撤销分发，再释放对应实例
   * @param id - 目标插件标识
   * @param enabled - 是否接受新请求
   */
  async setEnabled(id: string, enabled: boolean): Promise<void> {
    await pluginRegistry.modify(async () => {
      const rt = pluginRegistry.require(id);
      if (typeof enabled !== "boolean") throw new Error("无效的启用状态");
      if (rt.enabled === enabled && rt.status.state !== "error") return;
      if (enabled) {
        const conflicts = pluginRegistry.conflicts(rt.definition);
        if (!(await confirmPackage(rt.definition, conflicts))) return;
        if (pluginRegistry.closing) throw new Error("应用正在退出");
        pluginRegistry.attach(rt.definition, installation(id)!, true, conflicts);
      } else {
        store.setAndFlush("plugins.enabled", { ...store.get("plugins.enabled"), [id]: false });
        await pluginRegistry.detach(rt);
      }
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
