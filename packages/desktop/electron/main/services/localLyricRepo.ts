import { mediaProviderKey } from "@shared/utils/track";
import { watch, type FSWatcher } from "node:fs";
import { readdir } from "node:fs/promises";
import { extname, join } from "node:path";
import { readFileAutoEncoding } from "@main/utils/encoding";
import { store } from "@main/store";
import { normalize } from "@main/apis/common/lyric/utils";
import { buildFingerprint, getMatchedId } from "@main/database/lyricMatchCache";
import { DEFAULT_LYRIC_FORMAT_ORDER } from "@shared/types/lyrics";
import type { LyricFormat } from "lyric-kit";
import type { Track } from "@splayer/sdk";

const formats: Record<string, LyricFormat> = {
  ".ttml": "ttml",
  ".lrc": "lrc",
  ".lys": "lys",
  ".ass": "ass",
  ".srt": "srt",
};

interface Candidate {
  file: string;
  format: LyricFormat;
  artist: string;
}

type RepoIndex = Map<string, Candidate[]>;
const repositories = new Map<string, { watcher: FSWatcher; index: Promise<RepoIndex> }>();

interface TTMLMeta {
  name?: string;
  artist?: string;
  ids: string[];
}

/** XML 预定义命名实体映射 */
const XML_NAMED_ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
};

/**
 * 解码 XML 属性值中的命名实体与数字字符引用（单次扫描避免双重解码）
 * @param text - 原始 XML 属性文本
 * @returns 解码后的纯文本
 */
const decodeXmlEntities = (text: string): string =>
  text.replace(
    /&(?:#(\d+)|#x([0-9a-fA-F]+)|(amp|lt|gt|quot|apos));/gi,
    (match, dec?: string, hex?: string, named?: string) => {
      if (named) return XML_NAMED_ENTITIES[named.toLowerCase()] ?? match;
      const code = dec ? Number.parseInt(dec, 10) : Number.parseInt(hex!, 16);
      return Number.isFinite(code) && code >= 0 && code <= 0x10ffff
        ? String.fromCodePoint(code)
        : match;
    },
  );

/**
 * 从 XML 标签文本中读取并解码指定属性（兼容双引号与单引号包裹）
 * @param tag - 单个标签文本
 * @param name - 属性名
 * @returns 解码后的属性值
 */
const readAttr = (tag: string, name: string): string | undefined => {
  const match = tag.match(new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, "i"));
  const raw = match?.[1] ?? match?.[2];
  return raw === undefined ? undefined : decodeXmlEntities(raw);
};

/**
 * 从 TTML 文本头部提取 AMLL 元信息
 * @param text - TTML 原文
 * @returns 提取出的标题、歌手与平台 ID
 */
const extractTtmlMeta = (text: string): TTMLMeta => {
  const bodyAt = text.indexOf("<body");
  const head = bodyAt > 0 ? text.slice(0, bodyAt) : text.slice(0, 8000);
  const meta: TTMLMeta = { ids: [] };
  for (const tag of head.matchAll(/<amll:meta\b[^>]*>/gi)) {
    const key = readAttr(tag[0], "key");
    const value = readAttr(tag[0], "value");
    if (!key || !value) continue;
    if (key === "musicName" && !meta.name) meta.name = value;
    else if (key === "artists" && !meta.artist) meta.artist = value;
    else if (key.endsWith("MusicId") && key.length > 7)
      meta.ids.push(key.slice(0, -7) + ":" + value);
  }
  return meta;
};

/**
 * 递归索引一个歌词目录，仅保存匹配键和文件位置
 * @param root - 歌词库根目录
 * @returns 平台 ID、文件名 ID 和标题对应的候选文件
 */
const buildIndex = async (root: string): Promise<RepoIndex> => {
  const index: RepoIndex = new Map();

  /**
   * 扫描当前目录，跳过不可读的子目录和符号链接
   * @param dir - 当前目录
   */
  const visit = async (dir: string): Promise<void> => {
    const entries = await readdir(dir, { withFileTypes: true }).catch(() => []);
    for (const entry of entries) {
      const file = join(dir, entry.name);
      if (entry.isDirectory()) {
        await visit(file);
        continue;
      }
      const format = formats[extname(entry.name).toLowerCase()];
      if (!entry.isFile() || !format) continue;

      const keys: string[] = [];
      let title: string | undefined;
      let artist: string | undefined;
      if (format === "ttml" || format === "lrc" || format === "lys") {
        const text = await readFileAutoEncoding(file).catch(() => "");
        if (format === "ttml") {
          const meta = extractTtmlMeta(text);
          keys.push(...meta.ids);
          title = meta.name;
          artist = meta.artist;
        } else {
          const tags = text.slice(0, 4096).matchAll(/^[ \t]*\[(ti|ar):(.+?)\][ \t]*\r?$/gim);
          for (const [, key, value] of tags) {
            if (!value.trim()) continue;
            if (key.toLowerCase() === "ti") title = value;
            else artist = value;
          }
        }
      }
      // 带平台 ID 的 TTML 只按其声明的 ID 建索引，避免不同平台的数字 ID 串歌
      const fileId = entry.name.match(/(?:^|\.)(\d+)\.[^.]+$/)?.[1];
      if (fileId && keys.length === 0) keys.push("file:" + fileId);
      const titleKey = normalize(title);
      if (titleKey) keys.push("title:" + titleKey);
      const candidate: Candidate = { file, format, artist: normalize(artist) };
      for (const key of keys) {
        const list = index.get(key);
        if (list) list.push(candidate);
        else index.set(key, [candidate]);
      }
    }
  };
  await visit(root);
  return index;
};

/** 释放已移除或停用目录的监听器与索引 */
export const pruneLocalLyricRepos = (): void => {
  const dirs = store.get("localLyric.enableLocalLyricOverride")
    ? store.get("localLyric.repoDirs")
    : [];
  for (const [dir, repo] of repositories) {
    if (dirs.includes(dir)) continue;
    repo.watcher.close();
    repositories.delete(dir);
  }
};

/**
 * 复用目录索引及进行中的扫描，文件变化后交给下次匹配重建
 * @param dir - 歌词库根目录
 * @returns 当前目录的索引
 */
const getIndex = (dir: string): Promise<RepoIndex> => {
  const cached = repositories.get(dir);
  if (cached) return cached.index;

  let watcher: FSWatcher;
  /** 关闭当前监听，旧事件不能清掉后续建立的索引 */
  const invalidate = (): void => {
    if (repositories.get(dir)?.watcher === watcher) repositories.delete(dir);
    watcher.close();
  };
  try {
    watcher = watch(dir, { recursive: true, persistent: false }, (event, name) => {
      if (event === "rename" || !name || formats[extname(name).toLowerCase()]) invalidate();
    });
    watcher.once("error", invalidate);
  } catch {
    // 目录暂时离线或不支持监听时仍可按需读取
    return buildIndex(dir);
  }
  const index = buildIndex(dir).catch((error) => {
    invalidate();
    throw error;
  });
  repositories.set(dir, { watcher, index });
  return index;
};

/**
 * 按平台 ID、标题和已匹配的平台记录依次查找可读歌词
 * @param track - 当前歌曲
 * @param order - 用户设置的歌词格式优先级
 * @param platforms - 当前提供歌词库标识的在线平台
 * @returns 首份可用的歌词原文，未命中返回 null
 */
export const matchLocalLyric = async (
  track: Track,
  order: readonly LyricFormat[] = DEFAULT_LYRIC_FORMAT_ORDER,
  platforms: readonly { id: string; pluginId: string; lyrics?: { ttmlPrefix?: string } }[] = [],
): Promise<string | null> => {
  const dirs = store.get("localLyric.repoDirs");
  if (!store.get("localLyric.enableLocalLyricOverride") || !dirs.length) return null;
  const indexes = await Promise.all(dirs.map(getIndex));
  if (indexes.every((index) => !index.size)) return null;
  const attempted = new Set<string>();

  /**
   * 同名时先比对歌手，再按格式和目录顺序尝试候选
   * @param keys - 歌曲对应的索引键
   * @param artist - 按标题匹配时的首位歌手
   * @returns 首个可读且非空的文件内容
   */
  const readMatch = async (keys: string[], artist = ""): Promise<string | null> => {
    const candidates: Candidate[] = [];
    for (const index of indexes) {
      for (const key of keys) {
        const files = index.get(key);
        if (files) candidates.push(...files);
      }
    }
    /**
     * 同名歌曲优先选择歌手完全匹配的文件，其次选择部分匹配
     * @param name - 候选文件中的歌手
     * @returns 歌手匹配顺序，数值越小越优先
     */
    const artistRank = (name: string): number => {
      if (!artist || name === artist) return 0;
      return name && (artist.includes(name) || name.includes(artist)) ? 1 : 2;
    };
    const ranks = order.length ? order : DEFAULT_LYRIC_FORMAT_ORDER;
    candidates.sort((a, b) => {
      const aRank = ranks.indexOf(a.format);
      const bRank = ranks.indexOf(b.format);
      return (
        artistRank(a.artist) - artistRank(b.artist) ||
        (aRank < 0 ? ranks.length : aRank) - (bRank < 0 ? ranks.length : bRank)
      );
    });
    for (const { file } of candidates) {
      if (attempted.has(file)) continue;
      attempted.add(file);
      const text = await readFileAutoEncoding(file).catch(() => "");
      if (text.trim()) return text;
    }
    return null;
  };

  /**
   * 按声明的歌词库索引定位歌曲，数字 ID 也可匹配同名文件
   * @param prefix - 来源声明的 AMLL 索引前缀
   * @param id - 歌词查询标识
   * @param alternate - 来源的备用标识
   * @returns 首个可读的候选文本
   */
  const readById = (prefix: string, id: string, alternate?: string) => {
    const keys = [prefix + ":" + id];
    if (alternate && alternate !== id) keys.push(prefix + ":" + alternate);
    if (/^\d+$/.test(id)) keys.push("file:" + id);
    return readMatch(keys);
  };
  const primary = platforms.find((p) => p.id === track.source)?.lyrics?.ttmlPrefix;
  if (primary && !track.ownerId) {
    const hit = await readById(primary, track.lyricId ?? track.id, track.id);
    if (hit) return hit;
  }
  const titleHit = await readMatch(
    ["title:" + normalize(track.title)],
    normalize(track.artists[0]?.name),
  );
  if (titleHit) return titleHit;

  const fingerprint = buildFingerprint(track);
  for (const { id: platform, pluginId, lyrics } of platforms) {
    const ttml = lyrics?.ttmlPrefix;
    if (!ttml || track.ownerId) continue;
    const match = getMatchedId(fingerprint, mediaProviderKey(pluginId, platform));
    if (!match) continue;
    const hit = await readById(ttml, match.platformId, match.extra?.ttmlId);
    if (hit) return hit;
  }
  return null;
};
