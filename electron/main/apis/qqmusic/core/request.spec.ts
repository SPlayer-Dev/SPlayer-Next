import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@main/services/platformSessions", () => {
  let cookies: Record<string, string> = {};
  return {
    getSessionVersion: () => 0,
    getSessionCookies: () => cookies,
    saveSessionCookies: (_: string, next: Record<string, string>) => {
      cookies = next;
    },
    clearSessionCookies: () => {
      cookies = {};
    },
  };
});
vi.mock("@main/utils/logger", () => ({ coreLog: { info: vi.fn(), warn: vi.fn() } }));

import { qqmusicAuth } from "../auth";
import search from "../modules/search";
import userDetail from "../modules/user_detail";
import { credentialToSession } from "./credential";
import { normalizeQMSong } from "./song";
import { qqSongToTrack } from "@shared/utils/platform/qqmusic";
import {
  clearQQMusicCookies,
  getQQMusicCookies,
  getQQMusicUin,
  mergeQQMusicCookies,
  qmRequest,
  refreshQMCredential,
} from "./request";
import { normalizeQQMusicVip } from "./vip";

const fetchMock = vi.fn();

describe("QM 登录与业务请求", () => {
  beforeEach(() => {
    clearQQMusicCookies();
    mergeQQMusicCookies({ uin: "123456", qm_keyst: "saved-key" });
    fetchMock
      .mockReset()
      .mockImplementation(
        async () =>
          new Response(JSON.stringify({ code: 0, request: { code: 0, data: { ok: true } } })),
      );
    vi.stubGlobal("fetch", fetchMock);
  });
  afterEach(() => vi.unstubAllGlobals());

  it("手动登录和扫码统一去掉账号补位零，微信优先使用真实字符串账号", () => {
    expect(qqmusicAuth.setCookie({ uin: "o000123456", qm_keyst: "test" }).ok).toBe(true);
    expect(getQQMusicUin()).toBe("123456");
    expect(qqmusicAuth.setCookie({ uin: "o000", qm_keyst: "test" }).ok).toBe(false);
    expect(getQQMusicUin()).toBe("123456");
    const login = credentialToSession({ musicid: 1, str_musicid: "o09007199254740993" }, 1);
    expect(login.wxuin).toBe("9007199254740993");
  });

  it("会员权益缺失不等于非会员，普通账号等级不能当会员等级", () => {
    expect(normalizeQQMusicVip({ identity: { level: 1 } })).toBeUndefined();
    expect(normalizeQQMusicVip({ identity: { vip: 0, level: 1 } })).toEqual({ isVip: false });
    expect(normalizeQQMusicVip({ identity: { twelve: 1, level: 3 } })).toEqual({
      isVip: true,
      vipLevel: 3,
    });
  });

  it("空会员回包不能单独确认登录，也不清除原有会话", async () => {
    await expect(userDetail({})).rejects.toThrow("暂时无法校验");
    expect(getQQMusicUin()).toBe("123456");
  });

  it("业务拒绝 2001 不触发账号刷新", async () => {
    fetchMock.mockResolvedValueOnce(Response.json({ code: 0, request: { code: 2001 } }));
    await qmRequest("test.module", "Read", {}, { session: false });
    expect(fetchMock.mock.calls.map(([, init]) => JSON.parse(init.body).request.method)).toEqual([
      "Read",
      "Read",
    ]);
  });

  it("并发续期复用同一请求，迟到的成功响应不能覆盖新登录", async () => {
    const { promise, resolve } = Promise.withResolvers<Response>();
    fetchMock.mockReturnValueOnce(promise);
    const pending = Promise.all([refreshQMCredential(), refreshQMCredential()]);
    mergeQQMusicCookies({ uin: "789", qm_keyst: "new-session" });
    resolve(Response.json({ code: 0, request: { code: 0, data: { musickey: "old-session" } } }));
    await pending;
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(getQQMusicCookies()).toEqual({ uin: "789", qm_keyst: "new-session" });
  });

  it.each(["timeout", "auth"])("写请求遭遇 %s 时不重放", async (failure) => {
    if (failure === "timeout") fetchMock.mockRejectedValueOnce(new Error("timeout"));
    else fetchMock.mockResolvedValueOnce(new Response('{"code":0,"request":{"code":1000}}'));
    await expect(
      qmRequest("test.module", "Write", {}, { session: false, retry: false }),
    ).rejects.toThrow();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0][1].headers.Referer).toBe("https://y.qq.com/");
  });

  it("按实际 UTF-8 请求体签名，匿名请求不携带保存的账号", async () => {
    await expect(
      qmRequest(
        "test.module",
        "Test",
        { text: "中文 /+=" },
        {
          signed: true,
          session: false,
          auth: false,
        },
      ),
    ).resolves.toEqual({ ok: true });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe(
      "https://u.y.qq.com/cgi-bin/musics.fcg?sign=zzc1e5fa52xvbbw2xnh0dllekgdd2hmt5j9ya7ea27b8",
    );
    expect(init.body).toBe(
      '{"comm":{"ct":11,"cv":14090008,"v":14090008,"chid":"10003505","os_ver":"15","phonetype":"24122RKC7C","tmeAppID":"qqmusic","nettype":"NETWORK_WIFI","udid":"0","OpenUDID":"0","QIMEI36":"0","uin":"0"},"request":{"module":"test.module","method":"Test","param":{"text":"中文 /+="}}}',
    );
    expect(init.headers.Cookie).toBe("tmeLoginType=-1;");
  });

  it("未启用签名的接口保留原网关和登录凭据", async () => {
    await qmRequest("test.module", "Test", {}, { session: false });
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("https://u.y.qq.com/cgi-bin/musicu.fcg");
    expect(JSON.parse(init.body).comm).toMatchObject({ uin: "123456", authst: "saved-key" });
    expect(init.headers.Cookie).toBe("uin=123456; qm_keyst=saved-key");
  });

  it("歌曲收费按播放权限判断，母带和专辑价格不能推断 Hi-Res 或单曲付费", () => {
    const file = { size_new: [1024], size_flac: 512, size_hires: 0 };
    const pay = { price_album: 1000, pay_month: 0, pay_play: 0 };
    expect(qqSongToTrack(normalizeQMSong({ file, pay }))).toMatchObject({
      fee: 0,
      fileSize: 512,
      quality: { codec: "flac", bitsPerSample: 0, sampleRate: 0 },
    });
    pay.pay_play = 1;
    expect(qqSongToTrack(normalizeQMSong({ pay })).fee).toBe(4);
    pay.pay_month = 1;
    expect(
      qqSongToTrack(
        normalizeQMSong({
          file: { ...file, size_hires: 2048, hires_bitdepth: 24, hires_sample: 96000 },
          pay,
        }),
      ),
    ).toMatchObject({ fee: 1, fileSize: 2048, quality: { bitsPerSample: 24, sampleRate: 96000 } });
    expect(qqSongToTrack(normalizeQMSong({ pay: { ...pay, time_free: 1 } })).fee).toBe(0);
  });

  it.each([true, false])("四类搜索保留签名、分页和映射，已登录：%s", async (loggedIn) => {
    if (!loggedIn) clearQQMusicCookies();
    fetchMock.mockImplementation(
      async () =>
        new Response(
          JSON.stringify({
            code: 0,
            request: {
              code: 0,
              data: {
                meta: { sum: 100 },
                body: {
                  item_song: [{ id: 1, mid: "song", title: "晴天", interval: 269 }],
                  item_album: [{ albummid: "album", name: "叶惠美" }],
                  singer: [{ singerMID: "artist", singerName: "周杰伦" }],
                  item_songlist: [{ dissid: "playlist", dissname: "<em>周杰伦</em>精选" }],
                },
              },
            },
          }),
        ),
    );
    for (const [type, searchType, field, expected] of [
      [0, 0, "songs", { id: "1", mid: "song", name: "晴天", duration: 269000 }],
      [8, 2, "albums", { id: "album", name: "叶惠美" }],
      [9, 1, "artists", { id: "artist", name: "周杰伦" }],
      [2, 3, "playlists", { id: "playlist", name: "周杰伦精选" }],
    ] as const) {
      const result = await search({ keywords: "周杰伦", type, page: 2, limit: 50 });
      expect(result).toMatchObject({ code: 200, total: 100, [field]: [expected] });
      const [url, init] = fetchMock.mock.calls.at(-1)!;
      expect(new URL(url).pathname).toBe("/cgi-bin/musics.fcg");
      expect(new URL(url).searchParams.get("sign")).toMatch(/^zzc[a-z0-9]+$/);
      const body = JSON.parse(init.body);
      expect(body).toMatchObject({
        comm: { tmeAppID: "qqmusiclight", cv: "1003006", uin: loggedIn ? "123456" : "0" },
        request: {
          method: "DoSearchForQQMusicLite",
          param: { query: "周杰伦", search_type: searchType, page_num: 2, num_per_page: 50 },
        },
      });
      expect(body.comm.authst).toBe(loggedIn ? "saved-key" : undefined);
      expect(body.comm.tmeLoginType).toBe(loggedIn ? 2 : undefined);
      expect(init.headers.Cookie).toBe(
        loggedIn ? "uin=123456; qm_keyst=saved-key" : "tmeLoginType=-1;",
      );
    }
    expect(fetchMock).toHaveBeenCalledTimes(4);
  });
});
