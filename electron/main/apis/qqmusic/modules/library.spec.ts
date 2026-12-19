import { beforeEach, expect, it, vi } from "vitest";
import { getSessionVersion } from "@main/services/platformSessions";
import { qmRequest } from "../core/request";
import { userPlaylistDelete, userPlaylistTracks, userPlaylistUpdate } from "./library";

vi.mock("../core/request", () => ({
  getQQMusicUin: () => "9007199254740993",
  getQQMusicCookies: () => ({ qm_keyst: "fixture", euin: "internal" }),
  qmRequest: vi.fn(),
}));
vi.mock("@main/services/platformSessions", () => ({ getSessionVersion: vi.fn() }));

const request = vi.mocked(qmRequest);
const userId = "9007199254740993";
const personal = { userId, id: "7001", dirId: 12 };
const lists = {
  bFinish: true,
  v_playlist: [
    { tid: 7001, dirId: 12, uin: userId, updateTime: 99 },
    { tid: 7002, dirId: 201, uin: userId },
  ],
};
const dirinfo = {
  id: 7001,
  dirid: 12,
  owndir: 1,
  host_uin: Number(userId),
  encrypt_uin: "internal",
  dir_show: 2,
  picurl: "cover",
  picurl2: "full",
  vec_tagid: [5, 8],
};
const detail = {
  code: 0,
  subcode: 0,
  dirinfo,
  total_song_num: 0,
  songlist: [],
  encrypt_login: "internal",
};

beforeEach(() => {
  request.mockReset();
  vi.mocked(getSessionVersion).mockReturnValue(1);
});

it("QM 超出安全整数范围的 UIN 必须通过加密标识精确核对", async () => {
  request
    .mockResolvedValueOnce(detail)
    .mockResolvedValueOnce({ ...detail, dirinfo: { ...dirinfo, encrypt_uin: "different" } });
  const params = { ...personal, offset: 0 };
  const page = await userPlaylistTracks(params);
  expect(page.songs).toEqual([]);
  expect(JSON.stringify(page)).not.toContain("internal");
  await expect(userPlaylistTracks(params)).rejects.toThrow("归属");
});

it("QM 允许按目录总数翻页，但不将缺页结果用于移除确认", async () => {
  const page = {
    ...detail,
    total_song_num: undefined,
    dirinfo: { ...dirinfo, songnum: 2 },
    songlist: [{ mid: "A", title: "A" }],
  };
  request.mockResolvedValueOnce(page).mockResolvedValueOnce({ ...page, hasmore: 0 });
  const params = { ...personal, offset: 0 };
  await expect(userPlaylistTracks(params)).resolves.toMatchObject({ total: 2, nextOffset: 1 });
  await expect(userPlaylistTracks(params)).rejects.toThrow("分页");
});

it("QM 编辑保留私密状态、标签和封面，禁止重放写入", async () => {
  request
    .mockResolvedValueOnce(lists)
    .mockResolvedValueOnce(detail)
    .mockResolvedValueOnce({ retCode: 0 });
  await userPlaylistUpdate({ ...personal, name: "改名", description: "简介" });
  expect(request).toHaveBeenLastCalledWith(
    "music.musicasset.PlaylistBaseWrite",
    "EditPlaylist",
    expect.objectContaining({
      dirId: 12,
      dirShow: 2,
      dirNewPicUrl: "cover",
      dirNewPicUrl2: "full",
      dirNewtaglist: "5,8",
    }),
    expect.objectContaining({ retry: false, autoRefresh: false }),
  );
});

it("QM 拒绝删除喜欢目录、已被复用的目录、旧版本和切号前的歌单", async () => {
  request
    .mockResolvedValueOnce(lists)
    .mockResolvedValueOnce(lists)
    .mockResolvedValueOnce(lists)
    .mockImplementationOnce(async () => {
      vi.mocked(getSessionVersion).mockReturnValue(2);
      return lists;
    });
  await expect(userPlaylistDelete({ userId, id: "7002", dirId: 201 })).rejects.toThrow("不可编辑");
  await expect(userPlaylistDelete({ ...personal, id: "1" })).rejects.toThrow("不可编辑");
  await expect(userPlaylistDelete({ ...personal, revision: 98000 })).rejects.toThrow("已更新");
  await expect(userPlaylistDelete(personal)).rejects.toThrow("账号");
  expect(request.mock.calls.every((args) => args[1] === "GetPlaylistByUin")).toBe(true);
});
