// @vitest-environment node
import { DatabaseSync } from "node:sqlite";
import { expect, it } from "vitest";
import { migrate } from "./migration";

it.each([4, 5, 6])("修复版本 %i 的旧会话表，不覆盖已有凭据或回退版本", (version) => {
  const db = new DatabaseSync(":memory:");
  try {
    db.exec(`
      PRAGMA user_version = ${version};
      CREATE TABLE lyric_match_cache (extra TEXT);
      CREATE TABLE account_sessions (
        platform TEXT PRIMARY KEY, cookies TEXT NOT NULL DEFAULT '{}', updated_at INTEGER NOT NULL
      );
      INSERT INTO account_sessions VALUES ('qqmusic', '{"test":"legacy"}', 42);
    `);
    const connection = Object.assign(db, {
      /** 用内存库执行迁移中的版本读写 */
      pragma(sql: string) {
        return db.prepare(`PRAGMA ${sql}`).get()?.user_version;
      },
    }) as unknown as Parameters<typeof migrate>[0];
    migrate(connection);
    expect(db.prepare("SELECT * FROM account_sessions").get()).toEqual({
      platform: "qqmusic",
      cookies: '{"test":"legacy"}',
      updated_at: 42,
      encrypted_cookies: null,
    });
    db.exec("UPDATE account_sessions SET cookies = '{}', encrypted_cookies = X'0102'");
    migrate(connection);
    expect(
      db.prepare("SELECT hex(encrypted_cookies) AS value FROM account_sessions").get(),
    ).toEqual({ value: "0102" });
    expect(connection.pragma("user_version", { simple: true })).toBe(Math.max(5, version));
  } finally {
    db.close();
  }
});
