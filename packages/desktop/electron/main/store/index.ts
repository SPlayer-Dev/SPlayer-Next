import fs from "node:fs";
import path from "node:path";
import { app } from "electron";
import { writeFileSync as atomicWriteSync } from "atomically";
import { defaultSystemConfig } from "@shared/defaults/settings";
import type { SystemConfig } from "@shared/types/settings";
import type { ConfigPath, PathValue } from "./types";
import { deepMerge, getByPath, setByPath } from "./utils";
import { migrations } from "./migrations";
import { configDir } from "@main/utils/paths";

/** 配置文件路径 */
const configPath = path.join(configDir, "settings.json");
/** 配置版本键名 */
const META_KEY = "__configVersion";

/** 读取配置文件 */
const readFile = (): Record<string, unknown> => {
  try {
    const raw = JSON.parse(fs.readFileSync(configPath, "utf-8"));
    return raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
  } catch {
    return {};
  }
};

/** 防抖窗口 */
const FLUSH_DEBOUNCE_MS = 200;
let flushTimer: NodeJS.Timeout | null = null;

/** 同步写盘的内部实现 */
const writeNow = (config: SystemConfig): void => {
  const dir = path.dirname(configPath);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  atomicWriteSync(configPath, JSON.stringify(config, null, 2));
};

/** 取消等待中的后台写盘 */
const cancelFlush = (): void => {
  if (flushTimer !== null) {
    clearTimeout(flushTimer);
    flushTimer = null;
  }
};

/**
 * 立即写盘并取消已被覆盖的后台写入
 * @param config - 待写入的配置
 */
const flushImmediate = (config: SystemConfig): void => {
  writeNow(config);
  cancelFlush();
};

/**
 * 将配置写入磁盘
 * @param config - 等待写入的配置
 */
const flush = (config: SystemConfig): void => {
  cancelFlush();
  flushTimer = setTimeout(() => {
    flushTimer = null;
    try {
      writeNow(config);
    } catch {}
  }, FLUSH_DEBOUNCE_MS);
};

/**
 * 合并默认值并迁移旧配置，供启动和恢复备份使用
 * @param raw - 读入的配置
 * @returns 补全并迁移后的配置
 */
const loadConfig = (raw: Record<string, unknown>): SystemConfig => {
  const data = deepMerge(structuredClone(defaultSystemConfig), raw);

  let currentVersion: number = (raw[META_KEY] as number) ?? 0;
  const pending = migrations
    .filter((m) => m.version > currentVersion)
    .sort((a, b) => a.version - b.version);
  for (const m of pending) {
    m.migrate(data);
    currentVersion = m.version;
  }
  if (pending.length > 0) {
    (data as unknown as Record<string, unknown>)[META_KEY] = currentVersion;
  }

  return data;
};

/** 配置存储 */
let data = loadConfig(readFile());
try {
  flushImmediate(data);
} catch {}

app.on("before-quit", () => {
  try {
    flushImmediate(data);
  } catch {}
});

/**
 * 先原子写盘，再替换供 IPC 和服务读取的配置
 * @param next - 待提交的配置
 */
const commit = (next: SystemConfig): void => {
  flushImmediate(next);
  data = next;
};

/** 配置存储 */
export const store = {
  /**
   * 获取配置存储
   * @returns 配置存储
   */
  get store(): SystemConfig {
    return data;
  },

  /**
   * 获取配置值
   * @param keyPath 配置键路径
   * @returns 配置值
   */
  get<P extends ConfigPath>(keyPath: P): PathValue<SystemConfig, P> {
    return getByPath(data, keyPath) as PathValue<SystemConfig, P>;
  },

  /**
   * 设置配置值
   * @param keyPath 配置键路径
   * @param value 配置值
   * @returns 配置对象
   */
  set(keyPath: ConfigPath | (string & {}), value: unknown): void {
    setByPath(data, keyPath, value);
    flush(data);
  },

  /**
   * 持久化界面提交的单项配置
   * @param keyPath - 配置键路径
   * @param value - 待保存的值
   */
  setAndFlush(keyPath: string, value: unknown): void {
    const defaultValue = getByPath(defaultSystemConfig, keyPath);
    if (
      typeof defaultValue === "number" &&
      (typeof value !== "number" || !Number.isFinite(value))
    ) {
      throw new Error(`无效的数值设置: ${keyPath}`);
    }
    const next = structuredClone(data);
    setByPath(next, keyPath, value);
    commit(next);
  },

  /** 恢复默认配置，保留首次引导和协议同意记录 */
  clear(): void {
    const next = loadConfig({});
    next.system.onboardingCompleted = data.system.onboardingCompleted;
    next.system.agreedAgreementVersion = data.system.agreedAgreementVersion;
    commit(next);
  },

  /**
   * 迁移并持久化导入的配置
   * @param input - 备份中的主进程配置
   */
  replaceAll(input: unknown): void {
    if (!input || typeof input !== "object" || Array.isArray(input)) {
      throw new Error("无效的配置备份");
    }
    commit(loadConfig(input as Record<string, unknown>));
  },

  /** 立即将设置写入磁盘 */
  flushImmediate: () => flushImmediate(data),
};
