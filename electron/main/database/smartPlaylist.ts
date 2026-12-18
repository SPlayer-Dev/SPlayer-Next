import type { Track } from "@shared/types/player";
import type {
  SmartPlaylistCondition,
  SmartPlaylistDateField,
  SmartPlaylistDateOperator,
  SmartPlaylistField,
  SmartPlaylistMatchMode,
  SmartPlaylistNumberField,
  SmartPlaylistNumberOperator,
  SmartPlaylistOperator,
  SmartPlaylistPreviewResult,
  SmartPlaylistRules,
  SmartPlaylistSortField,
  SmartPlaylistSortOrder,
  SmartPlaylistTextField,
  SmartPlaylistTextOperator,
} from "@shared/types/playlist";
import { getDb } from "./index";
import { rowToTrack, type TrackRow } from "./queries";

const DAY_MS = 24 * 60 * 60 * 1000;

const TEXT_FIELDS = new Set<SmartPlaylistTextField>([
  "title",
  "artists",
  "album",
  "date",
  "genre",
  "comment",
  "path",
  "codec",
]);
const NUMBER_FIELDS = new Set<SmartPlaylistNumberField>(["bit_rate", "sample_rate", "play_count"]);
const DATE_FIELDS = new Set<SmartPlaylistDateField>(["scanned_at", "last_played_at"]);

const TEXT_OPERATORS = new Set<SmartPlaylistTextOperator>(["contains", "not_contains", "equals"]);
const NUMBER_OPERATORS = new Set<SmartPlaylistNumberOperator>(["gt", "lt", "equals"]);
const DATE_OPERATORS = new Set<SmartPlaylistDateOperator>(["within_days", "before_days"]);

const SORT_FIELDS = new Set<SmartPlaylistSortField>([
  "scanned_at",
  "date",
  "play_count",
  "artists",
  "title",
  "bit_rate",
]);

/** 默认智能歌单规则 */
export const DEFAULT_SMART_PLAYLIST_RULES: SmartPlaylistRules = {
  match: "all",
  conditions: [],
  sortBy: "scanned_at",
  sortOrder: "desc",
};

/** 排除被 CUE 分轨引用的容器整轨 */
const EXCLUDE_CUE_CONTAINER_SQL =
  "t.path NOT IN (SELECT cue_audio_path FROM tracks WHERE cue_audio_path IS NOT NULL)";

/** 联查本地播放次数与最后播放时间的基础 FROM 子句 */
const BASE_FROM_SQL = `
  FROM tracks t
  LEFT JOIN (
    SELECT
      track_id,
      COUNT(*) AS play_count,
      MAX(started_at) AS last_played_at
    FROM play_history
    WHERE source = 'local'
    GROUP BY track_id
  ) ps ON ps.track_id = t.id
`;

/** 转义 SQL LIKE 通配符 */
const escapeLike = (value: string): string => value.replace(/[%_\\]/g, "\\$&");

const isTextField = (field: string): field is SmartPlaylistTextField =>
  TEXT_FIELDS.has(field as SmartPlaylistTextField);

const isNumberField = (field: string): field is SmartPlaylistNumberField =>
  NUMBER_FIELDS.has(field as SmartPlaylistNumberField);

const isDateField = (field: string): field is SmartPlaylistDateField =>
  DATE_FIELDS.has(field as SmartPlaylistDateField);

const isValidOperatorForField = (
  field: SmartPlaylistField,
  operator: string,
): operator is SmartPlaylistOperator => {
  if (isTextField(field)) return TEXT_OPERATORS.has(operator as SmartPlaylistTextOperator);
  if (isNumberField(field)) return NUMBER_OPERATORS.has(operator as SmartPlaylistNumberOperator);
  return DATE_OPERATORS.has(operator as SmartPlaylistDateOperator);
};

/**
 * 校验并归一化智能歌单规则，在系统边界过滤非法字段与运算符
 * @param input - 外部传入的规则对象
 * @returns 归一化后的有效规则
 */
export const normalizeSmartPlaylistRules = (input: unknown): SmartPlaylistRules => {
  if (!input || typeof input !== "object") {
    throw new Error("智能歌单规则无效");
  }
  const raw = input as Partial<SmartPlaylistRules>;
  const match: SmartPlaylistMatchMode = raw.match === "any" ? "any" : "all";
  const sortBy: SmartPlaylistSortField =
    typeof raw.sortBy === "string" && SORT_FIELDS.has(raw.sortBy as SmartPlaylistSortField)
      ? (raw.sortBy as SmartPlaylistSortField)
      : "scanned_at";
  const sortOrder: SmartPlaylistSortOrder = raw.sortOrder === "asc" ? "asc" : "desc";

  const conditions: SmartPlaylistCondition[] = [];
  if (Array.isArray(raw.conditions)) {
    for (const item of raw.conditions) {
      if (!item || typeof item !== "object") continue;
      const field = item.field;
      if (
        typeof field !== "string" ||
        (!isTextField(field) && !isNumberField(field) && !isDateField(field))
      ) {
        continue;
      }
      if (typeof item.operator !== "string" || !isValidOperatorForField(field, item.operator)) {
        continue;
      }
      if (isTextField(field)) {
        const text =
          typeof item.value === "string" ? item.value.trim() : String(item.value ?? "").trim();
        conditions.push({ field, operator: item.operator, value: text });
      } else {
        const num = typeof item.value === "number" ? item.value : Number(item.value);
        if (!Number.isFinite(num)) continue;
        const clamped = isDateField(field) ? Math.max(0, num) : num;
        conditions.push({ field, operator: item.operator, value: clamped });
      }
    }
  }

  let limit: number | undefined;
  if (raw.limit !== undefined && raw.limit !== null) {
    const parsed = Math.floor(Number(raw.limit));
    if (Number.isFinite(parsed) && parsed > 0) {
      limit = parsed;
    }
  }

  return {
    match,
    conditions,
    sortBy,
    sortOrder,
    ...(limit !== undefined ? { limit } : {}),
  };
};

/**
 * 解析数据库存储的规则 JSON，解析失败时回落默认规则
 * @param raw - 数据库 rules_json 文本
 * @returns 归一化后的规则
 */
export const parseSmartPlaylistRules = (raw: string | null | undefined): SmartPlaylistRules => {
  if (!raw) return { ...DEFAULT_SMART_PLAYLIST_RULES, conditions: [] };
  try {
    return normalizeSmartPlaylistRules(JSON.parse(raw));
  } catch {
    return { ...DEFAULT_SMART_PLAYLIST_RULES, conditions: [] };
  }
};

/** 编译单条条件为参数化 SQL 片段；空文本条件返回 null 跳过 */
const compileCondition = (
  condition: SmartPlaylistCondition,
  nowMs: number,
): { sql: string; params: Array<string | number> } | null => {
  const { field, operator, value } = condition;

  if (isTextField(field)) {
    const text = String(value ?? "").trim();
    if (!text) return null;
    const likePattern = `%${escapeLike(text)}%`;

    if (field === "artists") {
      if (operator === "contains") {
        return {
          sql: `EXISTS (SELECT 1 FROM json_each(t.artists) a WHERE LOWER(COALESCE(json_extract(a.value, '$.name'), '')) LIKE LOWER(?) ESCAPE '\\')`,
          params: [likePattern],
        };
      }
      if (operator === "not_contains") {
        return {
          sql: `NOT EXISTS (SELECT 1 FROM json_each(t.artists) a WHERE LOWER(COALESCE(json_extract(a.value, '$.name'), '')) LIKE LOWER(?) ESCAPE '\\')`,
          params: [likePattern],
        };
      }
      return {
        sql: `EXISTS (SELECT 1 FROM json_each(t.artists) a WHERE LOWER(COALESCE(json_extract(a.value, '$.name'), '')) = LOWER(?))`,
        params: [text],
      };
    }

    const exprMap: Record<Exclude<SmartPlaylistTextField, "artists">, string> = {
      title: "COALESCE(t.title, '')",
      album: "COALESCE(json_extract(t.album, '$.name'), '')",
      date: "COALESCE(t.release_date, '')",
      genre: "COALESCE(t.genre, '')",
      comment: "COALESCE(t.comment, '')",
      path: "COALESCE(t.path, '')",
      codec: "COALESCE(t.codec, '')",
    };
    const expr = exprMap[field];

    if (operator === "contains") {
      return { sql: `LOWER(${expr}) LIKE LOWER(?) ESCAPE '\\'`, params: [likePattern] };
    }
    if (operator === "not_contains") {
      return { sql: `LOWER(${expr}) NOT LIKE LOWER(?) ESCAPE '\\'`, params: [likePattern] };
    }
    return { sql: `LOWER(${expr}) = LOWER(?)`, params: [text] };
  }

  if (isNumberField(field)) {
    const num = Number(value);
    if (!Number.isFinite(num)) return null;
    const exprMap: Record<SmartPlaylistNumberField, string> = {
      // 数据库存储 bps，规则以 kbps 比较，与界面展示单位保持一致
      bit_rate: "ROUND(COALESCE(t.bit_rate, 0) / 1000.0)",
      sample_rate: "COALESCE(t.sample_rate, 0)",
      play_count: "COALESCE(ps.play_count, 0)",
    };
    const opMap: Record<SmartPlaylistNumberOperator, string> = {
      gt: ">",
      lt: "<",
      equals: "=",
    };
    return {
      sql: `${exprMap[field]} ${opMap[operator as SmartPlaylistNumberOperator]} ?`,
      params: [num],
    };
  }

  const days = Number(value);
  if (!Number.isFinite(days) || days < 0) return null;
  const cutoff = Math.floor(nowMs - days * DAY_MS);

  if (field === "scanned_at") {
    return {
      sql: operator === "within_days" ? "t.scanned_at >= ?" : "t.scanned_at < ?",
      params: [cutoff],
    };
  }

  return {
    sql:
      operator === "within_days"
        ? "(ps.last_played_at IS NOT NULL AND ps.last_played_at >= ?)"
        : "(ps.last_played_at IS NOT NULL AND ps.last_played_at < ?)",
    params: [cutoff],
  };
};

/** 生成排序 SQL 片段（所有列名均来自白名单） */
const compileOrderBy = (
  sortBy: SmartPlaylistSortField,
  sortOrder: SmartPlaylistSortOrder,
): string => {
  const dir = sortOrder === "asc" ? "ASC" : "DESC";
  switch (sortBy) {
    case "date":
      return `(t.release_date IS NULL OR TRIM(t.release_date) = '') ASC, REPLACE(REPLACE(TRIM(COALESCE(t.release_date, '')), '/', '-'), '.', '-') ${dir}, t.id ASC`;
    case "play_count":
      return `COALESCE(ps.play_count, 0) ${dir}, COALESCE(ps.last_played_at, 0) ${dir}, t.id ASC`;
    case "artists":
      return `LOWER(COALESCE(json_extract(t.artists, '$[0].name'), '')) ${dir}, LOWER(t.title) ASC, t.id ASC`;
    case "title":
      return `LOWER(t.title) ${dir}, t.id ASC`;
    case "bit_rate":
      return `COALESCE(t.bit_rate, 0) ${dir}, t.id ASC`;
    case "scanned_at":
    default:
      return `t.scanned_at ${dir}, t.id ASC`;
  }
};

/** 编译后的智能歌单查询结构 */
export interface CompiledSmartQuery {
  fromWhereSql: string;
  orderBySql: string;
  whereParams: Array<string | number>;
  limit?: number;
}

/**
 * 将智能歌单规则编译为参数化 SQL 片段
 * @param rules - 智能歌单规则
 * @param nowMs - 参考当前时间戳，默认取 Date.now()
 * @returns 编译结果与绑定参数
 */
export const compileSmartPlaylistQuery = (
  rules: SmartPlaylistRules,
  nowMs = Date.now(),
): CompiledSmartQuery => {
  const normalized = normalizeSmartPlaylistRules(rules);
  const compiledConditions: string[] = [];
  const whereParams: Array<string | number> = [];

  for (const condition of normalized.conditions) {
    const compiled = compileCondition(condition, nowMs);
    if (!compiled) continue;
    compiledConditions.push(compiled.sql);
    whereParams.push(...compiled.params);
  }

  const whereClauses = [EXCLUDE_CUE_CONTAINER_SQL];
  if (compiledConditions.length > 0) {
    const combinator = normalized.match === "any" ? " OR " : " AND ";
    whereClauses.push(`(${compiledConditions.join(combinator)})`);
  }

  return {
    fromWhereSql: `${BASE_FROM_SQL} WHERE ${whereClauses.join(" AND ")}`,
    orderBySql: compileOrderBy(normalized.sortBy, normalized.sortOrder),
    whereParams,
    limit: normalized.limit,
  };
};

/**
 * 执行智能歌单规则并返回匹配的本地曲目列表
 * @param rules - 智能歌单规则
 * @param nowMs - 参考当前时间戳
 * @returns 匹配的有序 Track 列表
 */
export const querySmartPlaylistTracks = (
  rules: SmartPlaylistRules,
  nowMs = Date.now(),
): Track[] => {
  const compiled = compileSmartPlaylistQuery(rules, nowMs);
  const limitSql = compiled.limit ? " LIMIT ?" : "";
  const params = compiled.limit ? [...compiled.whereParams, compiled.limit] : compiled.whereParams;
  const rows = getDb()
    .prepare(`SELECT t.* ${compiled.fromWhereSql} ORDER BY ${compiled.orderBySql}${limitSql}`)
    .all(...params) as TrackRow[];
  return rows.map(rowToTrack);
};

/**
 * 预览智能歌单规则命中的曲目数量（计入 limit 上限）
 * @param rules - 智能歌单规则
 * @param nowMs - 参考当前时间戳
 * @returns 命中数量
 */
export const previewSmartPlaylist = (
  rules: SmartPlaylistRules,
  nowMs = Date.now(),
): SmartPlaylistPreviewResult => {
  const compiled = compileSmartPlaylistQuery(rules, nowMs);
  const row = getDb()
    .prepare(`SELECT COUNT(*) AS count ${compiled.fromWhereSql}`)
    .get(...compiled.whereParams) as { count: number };
  const count = compiled.limit ? Math.min(row.count, compiled.limit) : row.count;
  return { count };
};

/**
 * 获取智能歌单列表摘要所需的曲目数与封面（取排序后首张有封面的曲目）
 * @param rules - 智能歌单规则
 * @param nowMs - 参考当前时间戳
 * @returns 曲目数与封面 URL
 */
export const getSmartPlaylistSummaryMeta = (
  rules: SmartPlaylistRules,
  nowMs = Date.now(),
): { trackCount: number; cover?: string } => {
  const compiled = compileSmartPlaylistQuery(rules, nowMs);
  const countRow = getDb()
    .prepare(`SELECT COUNT(*) AS count ${compiled.fromWhereSql}`)
    .get(...compiled.whereParams) as { count: number };
  const trackCount = compiled.limit ? Math.min(countRow.count, compiled.limit) : countRow.count;
  if (trackCount === 0) return { trackCount: 0 };

  const limitSql = compiled.limit ? " LIMIT ?" : "";
  const params = compiled.limit ? [...compiled.whereParams, compiled.limit] : compiled.whereParams;
  const coverRow = getDb()
    .prepare(
      `SELECT cover FROM (
        SELECT t.cover ${compiled.fromWhereSql} ORDER BY ${compiled.orderBySql}${limitSql}
      ) WHERE cover IS NOT NULL LIMIT 1`,
    )
    .get(...params) as { cover?: string } | undefined;

  return { trackCount, cover: coverRow?.cover ?? undefined };
};
