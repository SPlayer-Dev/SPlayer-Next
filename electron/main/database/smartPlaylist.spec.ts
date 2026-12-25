// @vitest-environment node
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SmartPlaylistRules } from "@shared/types/playlist";

const state = vi.hoisted(() => ({ db: null as DatabaseSync | null }));
vi.mock("./index", () => ({ getDb: () => state.db }));

import {
  getSmartPlaylistSummaryMeta,
  previewSmartPlaylist,
  querySmartPlaylistTracks,
} from "./smartPlaylist";

const DAY_MS = 24 * 60 * 60 * 1000;
const NOW = 1_750_000_000_000;

describe("智能歌单 SQL 查询引擎", () => {
  beforeEach(() => {
    const db = new DatabaseSync(":memory:");
    state.db = db;
    db.exec(`
      CREATE TABLE tracks (
        id TEXT PRIMARY KEY,
        path TEXT NOT NULL UNIQUE,
        cue_path TEXT,
        cue_audio_path TEXT,
        cue_start_ms INTEGER,
        cue_end_ms INTEGER,
        title TEXT NOT NULL,
        track INTEGER,
        artists TEXT NOT NULL DEFAULT '[]',
        album TEXT,
        release_date TEXT,
        genre TEXT,
        comment TEXT,
        duration INTEGER NOT NULL,
        cover TEXT,
        codec TEXT,
        sample_rate INTEGER,
        bit_rate INTEGER,
        channels INTEGER,
        bits_per_sample INTEGER,
        file_size INTEGER NOT NULL,
        file_mtime INTEGER,
        file_ctime INTEGER,
        scanned_at INTEGER NOT NULL
      );
      CREATE TABLE play_history (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        track_id TEXT NOT NULL,
        source TEXT NOT NULL,
        started_at INTEGER NOT NULL,
        listened_ms INTEGER NOT NULL,
        track_json TEXT NOT NULL
      );
    `);

    const insertTrack = db.prepare(`
      INSERT INTO tracks (
        id, path, cue_path, cue_audio_path, title, artists, album, release_date, genre, comment,
        duration, cover, codec, sample_rate, bit_rate, channels,
        bits_per_sample, file_size, scanned_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    // 高解析 FLAC，最近 2 天入库，播放 3 次（最近 1 天播放）
    insertTrack.run(
      "t1",
      "D:/Music/Lossless/qilixiang.flac",
      null,
      null,
      "七里香",
      JSON.stringify([{ name: "周杰伦" }]),
      JSON.stringify({ name: "七里香" }),
      "2004-08-03",
      "Mandopop",
      "Hi-Res 典藏",
      299000,
      "cache://c1.jpg",
      "flac",
      96000,
      2400000,
      2,
      24,
      50_000_000,
      NOW - 2 * DAY_MS,
    );
    // 普通 MP3，40 天前入库，播放 1 次（20 天前播放）
    insertTrack.run(
      "t2",
      "D:/Music/Pop/night.mp3",
      null,
      null,
      "Night Drive",
      JSON.stringify([{ name: "Jay" }, { name: "Guest" }]),
      JSON.stringify({ name: "City Lights" }),
      "2023/02/15",
      "Synthwave",
      "Night mood",
      210000,
      "cache://c2.jpg",
      "mp3",
      44100,
      320000,
      2,
      16,
      8_000_000,
      NOW - 40 * DAY_MS,
    );
    // CUE 容器整轨（应被排除）
    insertTrack.run(
      "t3_container",
      "D:/Music/Cue/album.flac",
      null,
      null,
      "Full Album Container",
      JSON.stringify([{ name: "Various" }]),
      JSON.stringify({ name: "Live" }),
      "2018-11-21",
      "Live",
      "Original Rip",
      3600000,
      "cache://c3.jpg",
      "flac",
      44100,
      1000000,
      2,
      16,
      300_000_000,
      NOW - 5 * DAY_MS,
    );
    // CUE 分轨（引用上面的容器，应保留）
    insertTrack.run(
      "t4_cue",
      "D:/Music/Cue/album.cue#1",
      "D:/Music/Cue/album.cue",
      "D:/Music/Cue/album.flac",
      "Opening Live",
      JSON.stringify([{ name: "周杰伦" }]),
      JSON.stringify({ name: "Live" }),
      null,
      "Live",
      "Concert 2024",
      240000,
      null,
      "flac",
      48000,
      950000,
      2,
      16,
      300_000_000,
      NOW - 5 * DAY_MS,
    );

    const insertPlay = db.prepare(`
      INSERT INTO play_history (track_id, source, started_at, listened_ms, track_json)
      VALUES (?, ?, ?, ?, '{}')
    `);
    insertPlay.run("t1", "local", NOW - 10 * DAY_MS, 100000);
    insertPlay.run("t1", "local", NOW - 3 * DAY_MS, 100000);
    insertPlay.run("t1", "local", NOW - 1 * DAY_MS, 100000);
    insertPlay.run("t2", "local", NOW - 20 * DAY_MS, 100000);
    // 在线源同 id 记录不应混入本地统计
    insertPlay.run("t4_cue", "netease", NOW - 1 * DAY_MS, 100000);
  });

  afterEach(() => state.db?.close());

  it("自动排除被 CUE 引用的容器整轨并支持空条件全量匹配", () => {
    const rules: SmartPlaylistRules = {
      match: "all",
      conditions: [],
      sortBy: "scanned_at",
      sortOrder: "desc",
    };
    const tracks = querySmartPlaylistTracks(rules, NOW);
    expect(tracks.map((t) => t.id)).toEqual(["t1", "t4_cue", "t2"]);
    expect(previewSmartPlaylist(rules, NOW)).toEqual({ count: 3 });
  });

  it("支持文本字段（包含/不包含/等于）且按 json_each 精确匹配歌手", () => {
    // 搜索 "name" 不应误命中 JSON 键名
    const noJsonKeyHit = querySmartPlaylistTracks(
      {
        match: "all",
        conditions: [{ field: "artists", operator: "contains", value: "name" }],
        sortBy: "title",
        sortOrder: "asc",
      },
      NOW,
    );
    expect(noJsonKeyHit).toHaveLength(0);

    // 组合条件：codec = flac 且 artists 包含 周杰伦 且 path 不包含 Cue
    const combined = querySmartPlaylistTracks(
      {
        match: "all",
        conditions: [
          { field: "codec", operator: "equals", value: "FLAC" },
          { field: "artists", operator: "equals", value: "周杰伦" },
          { field: "path", operator: "not_contains", value: "Cue" },
        ],
        sortBy: "title",
        sortOrder: "asc",
      },
      NOW,
    );
    expect(combined.map((t) => t.id)).toEqual(["t1"]);

    // match: any + album / title
    const anyMatch = querySmartPlaylistTracks(
      {
        match: "any",
        conditions: [
          { field: "album", operator: "contains", value: "City" },
          { field: "title", operator: "equals", value: "Opening Live" },
        ],
        sortBy: "title",
        sortOrder: "asc",
      },
      NOW,
    );
    expect(anyMatch.map((t) => t.id)).toEqual(["t2", "t4_cue"]);

    // genre、date 与 comment 筛选（包含 / 不包含 / 等于）及按发布日期排序（空值恒排末尾）
    const genreAndComment = querySmartPlaylistTracks(
      {
        match: "all",
        conditions: [
          { field: "date", operator: "contains", value: "2004-08" },
          { field: "genre", operator: "equals", value: "mandopop" },
          { field: "comment", operator: "contains", value: "典藏" },
          { field: "comment", operator: "not_contains", value: "Night" },
        ],
        sortBy: "title",
        sortOrder: "asc",
      },
      NOW,
    );
    expect(genreAndComment.map((t) => t.id)).toEqual(["t1"]);
    expect(genreAndComment[0]?.date).toBe("2004-08-03");
    expect(genreAndComment[0]?.genre).toBe("Mandopop");
    expect(genreAndComment[0]?.comment).toBe("Hi-Res 典藏");

    const sortedByDateDesc = querySmartPlaylistTracks(
      {
        match: "all",
        conditions: [],
        sortBy: "date",
        sortOrder: "desc",
      },
      NOW,
    );
    expect(sortedByDateDesc.map((t) => t.id)).toEqual(["t2", "t1", "t4_cue"]);
  });

  it("支持数值字段（比特率 kbps、采样率 Hz、播放次数）", () => {
    const hiRes = querySmartPlaylistTracks(
      {
        match: "all",
        conditions: [
          { field: "bit_rate", operator: "gt", value: 1000 },
          { field: "sample_rate", operator: "equals", value: 96000 },
        ],
        sortBy: "bit_rate",
        sortOrder: "desc",
      },
      NOW,
    );
    expect(hiRes.map((t) => t.id)).toEqual(["t1"]);

    const exact320 = querySmartPlaylistTracks(
      {
        match: "all",
        conditions: [{ field: "bit_rate", operator: "equals", value: 320 }],
        sortBy: "title",
        sortOrder: "asc",
      },
      NOW,
    );
    expect(exact320.map((t) => t.id)).toEqual(["t2"]);

    const neverPlayed = querySmartPlaylistTracks(
      {
        match: "all",
        conditions: [{ field: "play_count", operator: "equals", value: 0 }],
        sortBy: "title",
        sortOrder: "asc",
      },
      NOW,
    );
    expect(neverPlayed.map((t) => t.id)).toEqual(["t4_cue"]);
  });

  it("支持时间字段（入库时间、最后播放时间）与排序和数量上限", () => {
    const recentAdded = querySmartPlaylistTracks(
      {
        match: "all",
        conditions: [{ field: "scanned_at", operator: "within_days", value: 7 }],
        sortBy: "play_count",
        sortOrder: "desc",
      },
      NOW,
    );
    expect(recentAdded.map((t) => t.id)).toEqual(["t1", "t4_cue"]);

    const oldPlayed = querySmartPlaylistTracks(
      {
        match: "all",
        conditions: [{ field: "last_played_at", operator: "before_days", value: 7 }],
        sortBy: "title",
        sortOrder: "asc",
      },
      NOW,
    );
    expect(oldPlayed.map((t) => t.id)).toEqual(["t2"]);

    // 限制数量为 1 时，预览数与摘要统计均受 limit 约束
    const limited: SmartPlaylistRules = {
      match: "all",
      conditions: [],
      sortBy: "play_count",
      sortOrder: "desc",
      limit: 1,
    };
    expect(querySmartPlaylistTracks(limited, NOW).map((t) => t.id)).toEqual(["t1"]);
    expect(previewSmartPlaylist(limited, NOW)).toEqual({ count: 1 });
    expect(getSmartPlaylistSummaryMeta(limited, NOW)).toEqual({
      trackCount: 1,
      cover: "cache://c1.jpg",
    });
  });
});
