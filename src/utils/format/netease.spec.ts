import { describe, expect, it } from "vitest";
import type { NeteaseSong } from "@shared/types/platform/netease";
import { songToTrack, songsToTracks } from "./netease";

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

describe("NCM云盘歌曲标记解析", () => {
  it("song.privilege.cs 为 true 时标记 cloud: true", () => {
    const track = songToTrack({
      id: 9001,
      name: "云盘曲目",
      privilege: { id: 9001, cs: true },
    } as unknown as NeteaseSong);

    expect(track.cloud).toBe(true);
  });

  it("songsToTracks 从并行 privileges.cs 补充云盘标记且不影响普通曲库歌曲", () => {
    const tracks = songsToTracks(
      [
        { id: 1001, name: "普通歌曲" } as NeteaseSong,
        { id: 1002, name: "云盘歌曲" } as NeteaseSong,
      ],
      [
        { id: 1001, cs: false },
        { id: 1002, cs: true },
      ] as any,
    );

    expect(tracks[0].cloud).toBeUndefined();
    expect(tracks[1].cloud).toBe(true);
  });
});
