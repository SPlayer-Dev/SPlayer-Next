import { afterEach, expect, it, vi } from "vitest";
import { searchCovers, searchSongs } from "./search";

afterEach(() => vi.unstubAllGlobals());

it("QM 歌手搜索遇到不足 30 条的页面仍按请求页宽翻页", async () => {
  const call = vi.fn().mockResolvedValue({
    ok: true,
    data: { code: 200, total: 90, artists: [{ id: "mid", name: "歌手", albumCount: 12 }] },
  });
  vi.stubGlobal("api", { apis: { call } });
  const page = await searchCovers("qqmusic", "artists", "歌手", 30, 50);
  expect(page.items[0]).toMatchObject({
    id: "mid",
    trackCount: 0,
    resource: { source: "qqmusic", kind: "artist" },
  });
  expect(page.hasMore).toBe(true);
  await searchCovers("qqmusic", "artists", "歌手", page.nextOffset, 50);
  expect(call.mock.calls.map(([, , params]) => [params.page, params.limit])).toEqual([
    [2, 30],
    [3, 30],
  ]);
});

it("KG 同一首歌的歌手可分别按 ID 和名称打开详情", async () => {
  const song = { hash: "hash", name: "单曲", artists: [{ id: 27, name: "甲" }, { name: "乙" }] };
  const call = vi.fn().mockResolvedValue({ ok: true, data: { code: 200, songs: [song] } });
  vi.stubGlobal("api", { apis: { call } });
  const { items } = await searchSongs("kugou", "单曲", 0, 50);
  expect(items[0].artists).toEqual([
    { id: "27", name: "甲" },
    { id: "乙", name: "乙" },
  ]);
});
