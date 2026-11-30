import { mkdir, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Track } from "@shared/types/player";

const state = vi.hoisted(() => ({
  dirs: [] as string[],
  enabled: true,
  getMatchedId: vi.fn(),
}));
vi.mock("node:fs/promises", async (load) => {
  const fs = await load<typeof import("node:fs/promises")>();
  return { ...fs, readdir: vi.fn(fs.readdir) };
});
vi.mock("@main/store", () => ({
  store: { get: (key: string) => (key === "localLyric.repoDirs" ? state.dirs : state.enabled) },
}));
vi.mock("@main/database/lyricMatchCache", () => ({
  buildFingerprint: () => "track",
  getMatchedId: state.getMatchedId,
}));

import { matchLocalLyric, pruneLocalLyricRepos } from "./localLyricRepo";

const song: Track = {
  id: "123",
  source: "netease",
  title: "夜曲",
  artists: [{ name: "周杰伦" }],
  duration: 0,
};
let root: string;

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "splayer-lyrics-"));
  state.dirs = [root];
  state.enabled = true;
  state.getMatchedId.mockReset();
});
afterEach(async () => {
  state.dirs = [];
  pruneLocalLyricRepos();
  await rm(root, { recursive: true, force: true });
});

it("同 ID 按格式偏好和目录顺序选择，空文件继续回退", async () => {
  const first = join(root, "A");
  const second = join(root, "B");
  for (const dir of [first, second]) await mkdir(dir);
  await writeFile(join(first, "123.lrc"), "第一目录");
  await writeFile(join(second, "收藏.123.lrc"), "第二目录");
  await writeFile(join(second, "123.ttml"), '<tt><amll:meta key="ncmMusicId" value="123"/></tt>');
  await writeFile(join(first, "123.ass"), " ");
  state.dirs = [first, second];
  expect(await matchLocalLyric(song)).toContain("<tt>");
  vi.mocked(readdir).mockClear();
  expect(await matchLocalLyric(song, ["ass", "lrc", "ttml"])).toBe("第一目录");
  state.dirs.reverse();
  expect(await matchLocalLyric(song, ["lrc"])).toBe("第二目录");
  expect(readdir).not.toHaveBeenCalled();
});

it("TTML 解码标题并保留多个平台 ID，文件名不能把它分配给其他平台", async () => {
  const text =
    "<tt><head><amll:meta key='musicName' value='A &amp; B&#x21;'/>" +
    "<amll:meta key='ncmMusicId' value='77'/><amll:meta key='ncmMusicId' value='78'/></head></tt>";
  await writeFile(join(root, "77.ttml"), text);
  expect(await matchLocalLyric({ ...song, title: "A & B!" })).toBe(text);
  for (const id of ["77", "78"]) expect(await matchLocalLyric({ ...song, id })).toBe(text);
  expect(await matchLocalLyric({ ...song, source: "qqmusic", extId: "77" })).toBeNull();
  expect(await matchLocalLyric({ ...song, source: "kugou", extId: "77" })).toBeNull();
});

it("QQ 的数字 songId 可匹配文件名，songmid 可匹配 TTML 或缓存记录", async () => {
  const qq = { ...song, source: "qqmusic", id: "abcMID" } as const;
  await writeFile(join(root, "abcMID.lys"), "仅文件名");
  await writeFile(join(root, "收藏.987.srt"), "数字 ID");
  expect(await matchLocalLyric(qq)).toBeNull();
  expect(await matchLocalLyric({ ...qq, extId: "987" })).toBe("数字 ID");
  state.getMatchedId.mockImplementation((_key, platform) =>
    platform === "qqmusic" ? { platformId: "987", extra: { mid: qq.id } } : null,
  );
  expect(await matchLocalLyric({ ...song, source: "local" })).toBe("数字 ID");
  const meta = '<tt><amll:meta key="qqMusicId" value="abcMID"/></tt>';
  await writeFile(join(root, "收藏.ttml"), meta);
  await vi.waitFor(async () => expect(await matchLocalLyric(qq)).toBe(meta));
});

it("按歌手区分同名歌词，子目录中的新增、原地修改与删除会更新索引", async () => {
  const sub = join(root, "收藏");
  await mkdir(sub);
  expect(await matchLocalLyric(song)).toBeNull();
  const file = join(sub, "自校.lrc");
  await writeFile(file, "[ti:夜曲]\n[ar:周杰伦]");
  await writeFile(join(sub, "翻唱.lys"), "[ti:夜曲]\n[ar:其他歌手]");
  await vi.waitFor(async () => expect(await matchLocalLyric(song)).toContain("周杰伦"));
  await writeFile(file, "[ti:新歌]\n[ar:周杰伦]");
  await vi.waitFor(async () => {
    expect(await matchLocalLyric({ ...song, title: "新歌" })).toContain("新歌");
    expect(await matchLocalLyric(song)).toContain("其他歌手");
  });
  await rm(file);
  await vi.waitFor(async () =>
    expect(await matchLocalLyric({ ...song, title: "新歌" })).toBeNull(),
  );
});

it("关闭时跳过扫描，并发匹配复用扫描，切换目录后旧请求不覆盖新结果", async () => {
  state.enabled = false;
  expect(await matchLocalLyric(song)).toBeNull();
  expect(readdir).not.toHaveBeenCalled();
  state.enabled = true;
  await writeFile(join(root, "123.lrc"), "旧目录");
  const other = join(root, "新目录");
  await mkdir(other);
  const pending = [matchLocalLyric(song), matchLocalLyric(song)];
  state.dirs = [other];
  pruneLocalLyricRepos();
  expect(await matchLocalLyric(song)).toBeNull();
  expect(await Promise.all(pending)).toEqual(["旧目录", "旧目录"]);
  expect(await matchLocalLyric(song)).toBeNull();
  expect(vi.mocked(readdir).mock.calls.filter(([dir]) => dir === root)).toHaveLength(1);
});
