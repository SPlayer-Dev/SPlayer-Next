import { describe, expect, it, vi } from "vitest";
import { API_DOMAIN, OS_MAP } from "../core/config";
import type { RequestFn } from "../core/types";
import {
  TOGETHER_MODULE_NAMES,
  togetherModules,
  together_device_notice,
  together_end,
  together_end_check,
  together_heartbeat,
  together_invitation_accept,
  together_list_report,
  together_play_report,
  together_playlist_get,
  together_privilege_get,
  together_reconnect_info,
  together_room_check,
  together_room_create,
  together_status,
  together_sync_notice,
} from "./listen_together";
import { buildTogetherShareLink, parseTogetherInvite } from "@shared/types/together";

const makeRequestMock = () =>
  vi.fn<RequestFn>().mockResolvedValue({ status: 200, body: { code: 200 }, cookie: [] });

describe("listen_together NCM eapi modules", () => {
  it("导出全部 15 个一起听接口模块", () => {
    expect(TOGETHER_MODULE_NAMES).toHaveLength(15);
    for (const name of TOGETHER_MODULE_NAMES) {
      expect(typeof togetherModules[name]).toBe("function");
    }
  });

  it("统一使用 Android EAPI 选项与 interface.music.163.com 域名", async () => {
    const request = makeRequestMock();
    await together_room_create({ cookie: { MUSIC_U: "u-token" } }, request);

    expect(request).toHaveBeenCalledWith(
      "/api/listen/together/room/create",
      { inviteUid: "", refer: "songplay_more" },
      expect.objectContaining({
        crypto: "eapi",
        domain: API_DOMAIN,
        retry: false,
        cookie: expect.objectContaining({
          MUSIC_U: "u-token",
          ...OS_MAP.android,
        }),
      }),
    );
  });

  it("验证房间端点路径、载荷序列化与写入 retry: false 策略", async () => {
    const request = makeRequestMock();

    await together_room_check({ roomId: "room-1" }, request);
    expect(request).toHaveBeenLastCalledWith(
      "/api/listen/together/room/check",
      { roomId: "room-1" },
      expect.not.objectContaining({ retry: false }),
    );

    await together_invitation_accept({ roomId: "room-1", inviterId: "42" }, request);
    expect(request).toHaveBeenLastCalledWith(
      "/api/listen/together/play/invitation/accept",
      { roomId: "room-1", inviterId: "42", refer: "inbox_invite" },
      expect.objectContaining({ retry: false }),
    );

    await together_status({}, request);
    expect(request).toHaveBeenLastCalledWith(
      "/api/listen/together/status/get",
      {},
      expect.objectContaining({ domain: API_DOMAIN, crypto: "eapi" }),
    );

    await together_end_check({ roomId: "room-1" }, request);
    expect(request).toHaveBeenLastCalledWith(
      "/api/listen/together/end/check",
      { roomId: "room-1" },
      expect.not.objectContaining({ retry: false }),
    );

    await together_end({ roomId: "room-1" }, request);
    expect(request).toHaveBeenLastCalledWith(
      "/api/listen/together/end/v2",
      {
        roomId: "room-1",
        shareInfo: "null",
        needRecord: "false",
        scene: "",
        exitType: "NORMAL_END",
        exitReason: "null",
      },
      expect.objectContaining({ retry: false }),
    );

    await together_privilege_get({ otherUserId: "42", songIds: ["20", "30"] }, request);
    expect(request).toHaveBeenLastCalledWith(
      "/api/listen/together/privilege/get",
      { otherUserId: "42", songIds: '["20","30"]' },
      expect.objectContaining({ retry: false, signal: expect.any(AbortSignal) }),
    );

    await together_heartbeat(
      {
        roomId: "room-1",
        songId: "123",
        playStatus: "PLAY",
        progress: 4500,
        playlistVersion: [{ userId: 42, version: 1 }],
      },
      request,
    );
    expect(request).toHaveBeenLastCalledWith(
      "/api/listen/together/heartbeat",
      {
        roomId: "room-1",
        songId: "123",
        playStatus: "PLAY",
        progress: "4500",
        playlistVersion: '[{"userId":42,"version":1}]',
      },
      expect.objectContaining({ domain: API_DOMAIN }),
    );

    await together_play_report(
      {
        roomId: "room-1",
        commandInfo: { commandType: "GOTO", targetSongId: "99", progress: 0 },
      },
      request,
    );
    expect(request).toHaveBeenLastCalledWith(
      "/api/listen/together/play/command/report",
      {
        roomId: "room-1",
        commandInfo: '{"commandType":"GOTO","targetSongId":"99","progress":0}',
      },
      expect.objectContaining({ retry: false }),
    );

    await together_playlist_get({ roomId: "room-1" }, request);
    expect(request).toHaveBeenLastCalledWith(
      "/api/listen/together/sync/playlist/get",
      { roomId: "room-1" },
      expect.not.objectContaining({ retry: false }),
    );

    await together_playlist_get(
      { roomId: "room-1", playlistParam: { displayList: ["1", "2"] } },
      request,
    );
    expect(request).toHaveBeenLastCalledWith(
      "/api/listen/together/sync/playlist/get",
      { roomId: "room-1", playlistParam: '{"displayList":["1","2"]}' },
      expect.not.objectContaining({ retry: false }),
    );

    await together_list_report(
      { roomId: "room-1", playlistParam: { commandType: "REPLACE" }, clientSeq: 3 },
      request,
    );
    expect(request).toHaveBeenLastCalledWith(
      "/api/listen/together/sync/list/command/report",
      {
        roomId: "room-1",
        playlistParam: '{"commandType":"REPLACE"}',
        clientSeq: "3",
      },
      expect.objectContaining({ retry: false }),
    );

    await together_reconnect_info({}, request);
    expect(request).toHaveBeenLastCalledWith(
      "/api/listen/together/restore/reconnect/info",
      {},
      expect.not.objectContaining({ retry: false }),
    );

    await together_device_notice({ roomId: "room-1" }, request);
    expect(request).toHaveBeenLastCalledWith(
      "/api/listen/together/device/reconnect/notice",
      { roomId: "room-1" },
      expect.objectContaining({ retry: false }),
    );

    await together_sync_notice({ roomId: "room-1" }, request);
    expect(request).toHaveBeenLastCalledWith(
      "/api/listen/together/sync/notice",
      { roomId: "room-1" },
      expect.objectContaining({ retry: false }),
    );
  });

  it("解析官方双人分享文案并拒绝多人/跟听链接", () => {
    const text =
      "来和我一起听歌吧～ https://st.music.163.com/listen-together/share/index.html?roomId=abc_123&inviterId=456789&songId=111。 (@网易云音乐)";
    expect(parseTogetherInvite(text)).toEqual({ roomId: "abc_123", inviterId: "456789" });

    expect(
      parseTogetherInvite(
        "https://st.music.163.com/listen-together/multishare/index.html?roomId=abc_123&inviterUid=456789&isFLT=false",
      ),
    ).toBeNull();

    expect(
      parseTogetherInvite(
        "https://st.music.163.com/listen-together/share/index.html?roomId=abc_123&inviterId=456789&isFLT=true",
      ),
    ).toBeNull();

    expect(buildTogetherShareLink("abc_123", "456789", "999")).toBe(
      "https://st.music.163.com/listen-together/share/index.html?roomId=abc_123&inviterId=456789&songId=999",
    );
  });
});
