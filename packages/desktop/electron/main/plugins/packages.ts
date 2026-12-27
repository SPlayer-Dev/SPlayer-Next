import fs from "node:fs";
import path from "node:path";
import { z } from "zod/v4";
import { writeFileSync } from "atomically";
import { isPluginId, type PackageManifest, type PlatformDescriptor } from "@splayer/sdk";
import type { PluginManifest } from "@shared/types/plugin";
import { pluginsDir } from "@main/utils/paths";
import { pluginLog } from "@main/utils/logger";
import { dropPluginSessions } from "@main/services/platformSessions";
import { packageDir, readManifest } from "./loader";
import { forgetPreferences } from "./preferences";
import { pluginStorageDrop } from "./storage";

/** 安装记录只保存版本摘要和来源，不保留本地安装包路径 */
export interface Installation {
  hash: string;
  installedAt: number;
  updatedAt?: number;
  installSource: PluginManifest["installSource"];
  previous?: Installation;
  /** 安装记录已切换，旧身份的数据清理完成前不得加载新包 */
  resetData?: boolean;
}

const file = path.join(pluginsDir, "installed.json");
const installs = new Map<string, Installation>();
let damagedIndex = false;

/**
 * 只加载包标识与安装记录一致的静态清单，单包损坏时允许尝试上一个已确认版本
 * @param id - 用户确认过的包标识
 * @param record - 当前版本或上一个有效版本
 * @returns 校验通过的清单
 */
const installedManifest = async (id: string, record: Installation): Promise<PackageManifest> => {
  const manifest = await readManifest(packageDir(record.hash));
  if (id !== manifest.id) throw new Error("插件身份与安装记录不一致");
  return manifest;
};

/**
 * 读取静态清单，先完成上次中断的身份切换，启动时不导入插件入口
 * @returns 按安装顺序排列的可用包清单
 */
export const readPackages = async (): Promise<Map<string, PackageManifest>> => {
  const result = new Map<string, PackageManifest>();
  if (!fs.existsSync(file)) return result;
  const index = z.object({
    packages: z.record(z.string(), z.unknown()),
  });
  let saved: z.infer<typeof index>;
  try {
    saved = index.parse(JSON.parse(fs.readFileSync(file, "utf8")));
  } catch {
    damagedIndex = true;
    pluginLog.warn("无法读取插件目录，本次启动跳过插件");
    return result;
  }
  const version = z.object({
    hash: z.string().regex(/^[a-f0-9]{64}$/),
    installedAt: z.number(),
    updatedAt: z.number().optional(),
    installSource: z.enum(["manual", "market"]),
  });
  const record = version.extend({
    previous: version.optional(),
    resetData: z.boolean().optional(),
  });
  for (const [id, value] of Object.entries(saved.packages)) {
    const parsed = record.safeParse(value);
    if (!isPluginId(id) || !parsed.success) {
      pluginLog.warn("忽略无效的插件安装记录");
      continue;
    }
    installs.set(id, parsed.data);
  }
  // 恢复中断的身份切换会重写整个索引，必须先读完其他插件的记录
  for (const [id, current] of installs) {
    try {
      const manifest = await installedManifest(id, current);
      if (current.resetData) await resetInstallationData(manifest, current);
      result.set(id, manifest);
    } catch {
      if (current.resetData) {
        pluginLog.warn("插件身份切换未完成，暂不加载", id);
        continue;
      }
      const previous = current.previous;
      const fallback = previous && (await installedManifest(id, previous).catch(() => undefined));
      if (previous && fallback) {
        installs.set(id, previous);
        result.set(id, fallback);
        pluginLog.warn("当前清单不可用，已恢复上一版插件", id);
      } else pluginLog.warn("插件清单缺失或不可用", id);
    }
  }
  return result;
};

/**
 * 取回包管理数据，绝不暴露给插件和 UI
 * @param id - 已安装插件的标识
 * @returns 本地安装记录，未安装时为空
 */
export const installation = (id: string): Installation | undefined => installs.get(id);

/**
 * 原子切换活动版本，写盘成功后才修改进程中的索引
 * @param manifest - 用于索引当前安装版本的包清单
 * @param record - 目标版本，省略时仅移除安装记录
 */
export const saveInstallation = (manifest: PackageManifest, record?: Installation): void => {
  const next = new Map(installs);
  if (record) next.set(manifest.id, record);
  else next.delete(manifest.id);
  fs.mkdirSync(pluginsDir, { recursive: true });
  // 损坏时仍允许离线启动，只在用户确认重新安装后才另存原文件
  if (damagedIndex) {
    fs.copyFileSync(file, file + ".damaged-" + Date.now(), fs.constants.COPYFILE_EXCL);
    damagedIndex = false;
  }
  writeFileSync(file, JSON.stringify({ packages: Object.fromEntries(next) }));
  if (record) installs.set(manifest.id, record);
  else installs.delete(manifest.id);
};

/**
 * 清理已确认更换身份的旧数据，中途退出时下次启动在注册前继续
 * @param manifest - 即将接管该标识的插件
 * @param record - 已经写入安装目录的新版本
 */
export const resetInstallationData = async (
  manifest: PackageManifest,
  record: Installation,
): Promise<void> => {
  const { id } = manifest;
  await pluginStorageDrop(id);
  await dropPluginSessions(id);
  forgetPreferences(id, { keepEnabled: true });
  saveInstallation(manifest, { ...record, resetData: undefined });
};

/** 用户确认切换时需要展示的平台与现有提供方 */
export interface PlatformConflict {
  platform: PlatformDescriptor;
  provider: PackageManifest;
}
