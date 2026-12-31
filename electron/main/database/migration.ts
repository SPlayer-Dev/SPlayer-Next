import type Database from "better-sqlite3";

/** 当前 schema 版本 */
const SCHEMA_VERSION = 7;

type TableInfoRow = { name: string };

/** 判断表是否存在指定列 */
const hasColumn = (d: Database.Database, table: string, column: string): boolean => {
  const rows = d.prepare(`PRAGMA table_info(${table})`).all() as TableInfoRow[];
  return rows.some((r) => r.name === column);
};

/**
 * 重建 playlists 表以支持智能歌单类型并新增 rules_json 列
 * @param d - SQLite 数据库实例
 */
const migratePlaylistsForSmart = (d: Database.Database): void => {
  const tableMeta = d
    .prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'playlists'")
    .get() as { sql?: string } | undefined;
  const needsRebuild =
    !hasColumn(d, "playlists", "rules_json") || Boolean(tableMeta?.sql?.includes("type = 'local'"));
  if (!needsRebuild) return;

  const hasRulesCol = hasColumn(d, "playlists", "rules_json");
  d.transaction(() => {
    d.exec(`
      CREATE TABLE playlists_new (
        id TEXT PRIMARY KEY,
        type TEXT NOT NULL CHECK(type IN ('local', 'smart')),
        title TEXT NOT NULL,
        description TEXT,
        cover TEXT,
        rules_json TEXT,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );
      INSERT INTO playlists_new (id, type, title, description, cover, rules_json, created_at, updated_at)
      SELECT id, type, title, description, cover, ${hasRulesCol ? "rules_json" : "NULL"}, created_at, updated_at
      FROM playlists;
      DROP TABLE playlists;
      ALTER TABLE playlists_new RENAME TO playlists;
      CREATE INDEX IF NOT EXISTS idx_playlists_type ON playlists(type, updated_at DESC);
    `);
  })();
};

/** 执行数据库迁移 */
export const migrate = (d: Database.Database): void => {
  const version = d.pragma("user_version", { simple: true }) as number;
  let v = version;

  // v1 → v2: 添加 file_mtime / file_ctime 列
  if (v < 2) {
    if (!hasColumn(d, "tracks", "file_mtime")) {
      d.exec("ALTER TABLE tracks ADD COLUMN file_mtime INTEGER");
    }
    if (!hasColumn(d, "tracks", "file_ctime")) {
      d.exec("ALTER TABLE tracks ADD COLUMN file_ctime INTEGER");
    }
    v = 2;
  }

  // v2 → v3: 添加 track 列
  if (v < 3) {
    if (!hasColumn(d, "tracks", "track")) {
      d.exec("ALTER TABLE tracks ADD COLUMN track INTEGER");
    }
    v = 3;
  }

  // v3 → v4: 添加 CUE 分轨列
  if (v < 4) {
    if (!hasColumn(d, "tracks", "cue_path")) {
      d.exec("ALTER TABLE tracks ADD COLUMN cue_path TEXT");
    }
    if (!hasColumn(d, "tracks", "cue_audio_path")) {
      d.exec("ALTER TABLE tracks ADD COLUMN cue_audio_path TEXT");
    }
    if (!hasColumn(d, "tracks", "cue_start_ms")) {
      d.exec("ALTER TABLE tracks ADD COLUMN cue_start_ms INTEGER");
    }
    if (!hasColumn(d, "tracks", "cue_end_ms")) {
      d.exec("ALTER TABLE tracks ADD COLUMN cue_end_ms INTEGER");
    }
    v = 4;
  }

  // v4 → v5: 扩展 playlists 表支持 smart 类型与 rules_json 列
  if (v < 5) {
    migratePlaylistsForSmart(d);
    v = 5;
  }

  // v5 → v6: 为 tracks 表添加 genre / comment 列
  if (v < 6) {
    if (!hasColumn(d, "tracks", "genre")) {
      d.exec("ALTER TABLE tracks ADD COLUMN genre TEXT");
    }
    if (!hasColumn(d, "tracks", "comment")) {
      d.exec("ALTER TABLE tracks ADD COLUMN comment TEXT");
    }
    v = 6;
  }

  // v6 → v7: 为 tracks 表添加 release_date 列
  if (v < 7) {
    if (!hasColumn(d, "tracks", "release_date")) {
      d.exec("ALTER TABLE tracks ADD COLUMN release_date TEXT");
    }
    v = 7;
  }

  // 版本无关部分
  // 补 lyric_match_cache.extra 列
  if (!hasColumn(d, "lyric_match_cache", "extra")) {
    d.exec("ALTER TABLE lyric_match_cache ADD COLUMN extra TEXT");
  }

  if (v < SCHEMA_VERSION) v = SCHEMA_VERSION;
  if (v !== version) {
    d.pragma(`user_version = ${v}`);
  }
};
