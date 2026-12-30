// @vitest-environment node
import { DatabaseSync } from "node:sqlite";
import type Database from "better-sqlite3";
import { expect, it, vi } from "vitest";
import { getAlbumTracks, getFileRecords, upsertTracks, type UpsertTrack } from "./queries";
import { migrate } from "./migration";

const state = vi.hoisted(() => ({ db: null as DatabaseSync | null }));
vi.mock("./index", () => ({ getDb: () => state.db }));
vi.mock("@main/store", () => ({ store: { get: () => ({ hiddenFolders: [] }) } }));

it("旧库重扫一次，保留歌曲 ID，按碟号和音轨号提供播放顺序", () => {
  using db = new DatabaseSync(":memory:");
  state.db = Object.assign(db, {
    pragma: (sql: string, opts?: { simple: boolean }) =>
      opts?.simple ? db.prepare("PRAGMA " + sql).get()?.user_version : db.exec("PRAGMA " + sql),
    transaction: (op: () => void) => op,
  });
  db.exec(`PRAGMA user_version = 4;
    CREATE TABLE lyric_match_cache (extra TEXT);
    CREATE TABLE tracks (id TEXT PRIMARY KEY, path TEXT UNIQUE, title TEXT, artists TEXT, album TEXT,
      cue_path TEXT, cue_audio_path TEXT, cue_start_ms INTEGER, cue_end_ms INTEGER, track INTEGER,
      duration INTEGER, cover TEXT, codec TEXT, sample_rate INTEGER, bit_rate INTEGER, channels INTEGER,
      bits_per_sample INTEGER, file_size INTEGER, file_mtime INTEGER, file_ctime INTEGER, scanned_at INTEGER);
    INSERT INTO tracks (id,path,file_size,file_mtime,scanned_at) VALUES ('old','a',100,500,800);`);
  migrate(db as unknown as Database.Database);
  expect(getFileRecords()).toEqual([{ path: "a", size: 0, mtime: 500 }]);
  const track = (id: string, path: string, disc?: number, number?: number): UpsertTrack => ({
    id,
    path,
    title: id,
    disc,
    track: number,
    artists: [],
    album: { id: "A", name: "A" },
    duration: 1000,
    mtime: 500,
    ctime: 300,
    fileSize: 100,
  });
  upsertTracks([
    track("old", "a", 2, 1),
    track("one-two", "z", 1, 2),
    track("one-one", "y", undefined, 1),
    track("two-last", "b", 2),
  ]);
  expect(getAlbumTracks("A").map(({ id, disc }) => [id, disc])).toEqual([
    ["one-one", undefined],
    ["one-two", 1],
    ["old", 2],
    ["two-last", 2],
  ]);
  expect(getFileRecords().every((file) => file.size === 100 && file.mtime === 500)).toBe(true);
});
