import { mkdir, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Track } from "@splayer/sdk";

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

import { matchLocalLyric as findLocalLyric, pruneLocalLyricRepos } from "./localLyricRepo";
import type { LyricFormat } from "lyric-kit";
/**
 * 用两个不同的歌词库前缀模拟已装平台
 * @param track - 待匹配曲目
 * @param order - 格式优先级
 * @returns 第一个匹配结果
 */
const matchLocalLyric = (track: Track, order?: LyricFormat[]) =>
  findLocalLyric(track, order, [
    { id: "first", pluginId: "test.first", lyrics: { ttmlPrefix: "alpha" } },
    { id: "second", pluginId: "test.second", lyrics: { ttmlPrefix: "beta" } },
  ]);

const song: Track = {
  id: "123",
  source: "first",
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
  await writeFile(join(second, "123.ttml"), '<tt><amll:meta key="alphaMusicId" value="123"/></tt>');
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
    "<amll:meta key='alphaMusicId' value='77'/><amll:meta key='alphaMusicId' value='78'/></head></tt>";
  await writeFile(join(root, "77.ttml"), text);
  expect(await matchLocalLyric({ ...song, title: "A & B!" })).toBe(text);
  for (const id of ["77", "78"]) expect(await matchLocalLyric({ ...song, id })).toBe(text);
  expect(await matchLocalLyric({ ...song, source: "second", lyricId: "77" })).toBeNull();
  expect(await matchLocalLyric({ ...song, source: "third", lyricId: "77" })).toBeNull();
});

it("数字歌词标识可匹配文件名，备用标识可匹配 TTML 或缓存记录", async () => {
  const qq = { ...song, source: "second", id: "abcMID" } as const;
  await writeFile(join(root, "abcMID.lys"), "仅文件名");
  await writeFile(join(root, "收藏.987.srt"), "数字 ID");
  expect(await matchLocalLyric(qq)).toBeNull();
  expect(await matchLocalLyric({ ...qq, lyricId: "987" })).toBe("数字 ID");
  state.getMatchedId.mockImplementation((_key, platform) =>
    platform === "test.second/second" ? { platformId: "987", extra: { ttmlId: qq.id } } : null,
  );
  expect(await matchLocalLyric({ ...song, source: "local" })).toBe("数字 ID");
  const meta = '<tt><amll:meta key="betaMusicId" value="abcMID"/></tt>';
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
