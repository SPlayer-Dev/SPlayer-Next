import { describe, expect, it } from "vitest";
import type { Track } from "@shared/types/player";
import type { NeteaseSong } from "@shared/types/platform/netease";
import { firstPlayableId, songToTrack } from "./netease";

describe("NCM歌曲歌手格式化", () => {
  it.each(["ar", "artists"])("过滤 %s 中的空名称，保留有效歌手", (field) => {
    const song = {
      id: 325,
      name: "云盘歌曲",
      [field]: [{ id: 0, name: null }, { id: 1 }, { id: 2, name: " " }, { id: 3, name: " 歌手 " }],
    } as unknown as NeteaseSong;

    expect(songToTrack(song).artists).toEqual([{ id: "3", name: "歌手" }]);
  });

  it("歌手名称为空的云盘歌曲仍可生成播放信息", () => {
    const song = {
      id: 325,
      name: "云盘歌曲",
      ar: [{ id: 0, name: null }],
      pc: {},
    } as unknown as NeteaseSong;

    expect(songToTrack(song)).toMatchObject({
      id: "325",
      title: "云盘歌曲",
      artists: [],
      cloud: true,
    });
  });
});

const track = (overrides: Partial<Track> = {}): Track => ({
  id: "123",
  source: "netease",
  title: "歌曲",
  artists: [],
  duration: 1_000,
  ...overrides,
});

describe("firstPlayableId", () => {
  it("跳过仅购买曲目取第一首可播放曲目", () => {
    expect(firstPlayableId([track({ id: "a", fee: 4 }), track({ id: "b", fee: 1 })])).toBe("b");
  });

  it("没有可播放曲目时返回 undefined", () => {
    expect(firstPlayableId([track({ id: "a", fee: 4 })])).toBeUndefined();
    expect(firstPlayableId([])).toBeUndefined();
  });
});

describe("NCM歌曲脏标解析", () => {
  it("根据 mark 的脏标位识别 Explicit 版本", () => {
    const track = songToTrack({ id: 1, name: "Lose Yourself", mark: 1 << 20 } as NeteaseSong);

    expect(track).toMatchObject({ title: "Lose Yourself", explicit: true });
  });

  it("不通过歌名后缀猜测脏标", () => {
    const track = songToTrack({ id: 1, name: "Lose Yourself (Explicit)" } as NeteaseSong);

    expect(track.title).toBe("Lose Yourself (Explicit)");
    expect(track.explicit).toBeUndefined();
  });
});

describe("NCM歌曲碟片解析", () => {
  it.each([
    ["1 致天堂的信 Letters to Heaven", { disc: 1, discTitle: "致天堂的信 Letters to Heaven" }],
    ["02", { disc: 2, discTitle: undefined }],
    ["CD3", { disc: 3, discTitle: undefined }],
    ["", { disc: undefined, discTitle: undefined }],
  ])("解析 %j", (cd, expected) => {
    const song = { id: 1, name: "歌曲", cd } as unknown as NeteaseSong;
    const track = songToTrack(song);
    expect({ disc: track.disc, discTitle: track.discTitle }).toEqual(expected);
  });
});
