import { beforeEach, describe, expect, it, vi } from "vitest";
import { NeteaseApiError, neteaseRaw } from "@/apis/netease";
import { neteaseTogetherApi, serializeTogetherList } from "./netease";

vi.mock("@/apis/netease", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/apis/netease")>();
  return {
    ...actual,
    neteaseRaw: vi.fn(),
  };
});

const rawMock = vi.mocked(neteaseRaw);

describe("neteaseTogetherApi", () => {
  beforeEach(() => {
    rawMock.mockReset();
  });

  it("接受邀请时默认上报私信来源，外部分享使用指定来源", async () => {
    rawMock.mockResolvedValue({ status: 200, body: { code: 200, data: {} } });
    await neteaseTogetherApi.acceptInvitation("room-1", "42");
    await neteaseTogetherApi.acceptInvitation("room-1", "42", "third_party_invite");
    expect(rawMock.mock.calls.map(([name, params]) => [name, params])).toEqual([
      ["together_invitation_accept", { roomId: "room-1", inviterId: "42", refer: "inbox_invite" }],
      [
        "together_invitation_accept",
        { roomId: "room-1", inviterId: "42", refer: "third_party_invite" },
      ],
    ]);
  });

  it("serializeTogetherList 按官方协议构造普通列表与 REPLACE 载荷", () => {
    const list = {
      anchor: "100",
      anchorPosition: 1,
      mode: "ORDER_LOOP" as const,
      display: ["99", "100", "101"],
      random: [],
    };
    expect(serializeTogetherList(list)).toEqual({
      anchorSongId: "100",
      anchorPosition: 1,
      clientSeq: 0,
      displayList: ["99", "100", "101"],
      playMode: "ORDER_LOOP",
    });

    expect(
      serializeTogetherList(list, { versions: [{ userId: "42", version: 2 }], clientSeq: 5 }),
    ).toEqual({
      anchorSongId: "100",
      anchorPosition: 1,
      clientSeq: 5,
      displayList: ["99", "100", "101"],
      playMode: "ORDER_LOOP",
      commandType: "REPLACE",
      version: [{ userId: 42, version: 2 }],
    });
  });

  it.each(["RANDOM", "ORDER_LOOP"] as const)(
    "单独切到 %s 上报无锚点的播放模式命令",
    async (mode) => {
      rawMock.mockResolvedValueOnce({ status: 200, body: { code: 200, data: { result: true } } });
      const display = ["99", "100"];
      const random = mode === "RANDOM" ? ["100", "99"] : [];
      await neteaseTogetherApi.reportReplaceQueue({
        roomId: "room-1",
        list: { anchor: "100", anchorPosition: 1, mode, display, random },
        versions: [{ userId: "42", version: 2 }],
        clientSeq: 5,
        commandType: "PLAYMODE_CHANGE",
      });
      const [name, query] = rawMock.mock.calls[0];
      expect(name).toBe("together_list_report");
      expect(JSON.parse(String(query?.playlistParam))).toEqual({
        anchorSongId: "",
        anchorPosition: -1,
        commandType: "PLAYMODE_CHANGE",
        displayList: display,
        randomList: random,
        playMode: mode,
        clientSeq: 5,
        version: [{ userId: 42, version: 2 }],
      });
    },
  );

  it("首次拉取只传房间号，不能用本地歌单请求差量", async () => {
    rawMock.mockResolvedValueOnce({
      status: 200,
      body: { code: 200, data: { playlist: { displayList: { result: ["42"] } } } },
    });
    const result = await neteaseTogetherApi.getPlaylist("room-1");
    expect(rawMock.mock.calls[0][1]).toEqual({ roomId: "room-1" });
    expect(result.playlist?.display).toEqual(["42"]);
  });

  it("解析 sync/playlist/get 中的列表、版本与播放指令", async () => {
    rawMock.mockResolvedValueOnce({
      status: 200,
      body: {
        code: 200,
        data: {
          playlist: {
            displayList: { changed: true, result: [101, "102"] },
            randomList: { changed: false, result: [] },
            playMode: "SINGLE_LOOP",
            replace: false,
            version: [{ userId: 42, version: 3 }],
          },
          playCommand: {
            commandType: "GOTO",
            playStatus: "PLAY",
            formerSongId: "101",
            targetSongId: 102,
            progress: 1200,
            clientSeq: 2,
            serverSeq: 1700000000000,
            userId: 99,
            triggerType: "MANUAL",
          },
        },
      },
    });

    const res = await neteaseTogetherApi.getPlaylist("room-1", {
      anchor: "101",
      anchorPosition: 0,
      mode: "ORDER_LOOP",
      display: ["101"],
      random: [],
    });

    expect(res.outcome).toBe("acknowledged");
    expect(res.playlist).toEqual({
      display: ["101", "102"],
      random: [],
      displayChanged: true,
      randomChanged: false,
      replace: false,
      mode: "SINGLE_LOOP",
      versions: [{ userId: "42", version: 3 }],
    });
    expect(res.reportedPlay).toEqual({
      action: "GOTO",
      status: "PLAY",
      former: "101",
      target: "102",
      progressMs: 1200,
      clientSeq: 2,
      serverSeq: 1700000000000,
      userId: "99",
      trigger: "MANUAL",
    });
  });

  it("将 488 房间失效与 hintText 结构化为 provider_rejected", async () => {
    rawMock.mockRejectedValueOnce(
      new NeteaseApiError("room invalid", 488, {
        code: 488,
        data: { type: "ERROR_ROOM_INVALID", hintText: "房间已结束" },
      }),
    );

    const res = await neteaseTogetherApi.sendHeartbeat({
      roomId: "room-1",
      songId: "101",
      status: "PLAY",
      progressMs: 0,
      versions: [],
    });

    expect(res).toEqual({
      outcome: "rejected",
      error: "provider_rejected",
      providerCode: 488,
      resultType: "ERROR_ROOM_INVALID",
      hint: "房间已结束",
    });
  });

  it.each([{ result: false }, { code: 400 }, { type: "ERROR_ROOM_INVALID" }])(
    "退出房间时识别 HTTP 200 内的业务错误 %o",
    async (data) => {
      rawMock.mockResolvedValueOnce({ status: 200, body: { code: 200, data } });
      expect((await neteaseTogetherApi.endRoom("room-1")).outcome).toBe("rejected");
    },
  );

  it("退出接口兼容没有 data 的成功响应，保留内层 488 错误", async () => {
    rawMock.mockResolvedValueOnce({ status: 200, body: { code: 200 } });
    expect((await neteaseTogetherApi.endRoom("room-1")).outcome).toBe("acknowledged");
    rawMock.mockResolvedValueOnce({ status: 200, body: { code: 200, data: { code: 488 } } });
    expect(
      await neteaseTogetherApi.reportPlay({
        roomId: "room-1",
        action: "PLAY",
        former: "101",
        target: "101",
        status: "PLAY",
        progressMs: 0,
        clientSeq: 1,
        trigger: "MANUAL",
      }),
    ).toMatchObject({ outcome: "rejected", error: "provider_rejected", providerCode: 488 });
  });

  it("写接口返回 result=false 时标记为 rejected", async () => {
    rawMock.mockResolvedValueOnce({
      status: 200,
      body: { code: 200, data: { result: false } },
    });

    const res = await neteaseTogetherApi.reportPlay({
      roomId: "room-1",
      action: "PAUSE",
      former: "101",
      target: "101",
      status: "PAUSE",
      progressMs: 5000,
      clientSeq: 1,
      trigger: "MANUAL",
    });

    expect(res.outcome).toBe("rejected");
    expect(res.error).toBe("provider_rejected");
  });
});
