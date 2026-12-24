import { createCipheriv } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({ fetch: vi.fn(), web: vi.fn(), warn: vi.fn() }));
vi.mock("@main/utils/proxy", () => ({ fetchWithProxy: api.fetch }));
vi.mock("@main/utils/logger", () => ({ neteaseLog: { warn: api.warn } }));
vi.mock("./webClient", () => ({ requestWithWebClient: api.web }));
vi.mock("./device", () => ({ getAnonymousToken: () => "", getDeviceId: () => "device" }));

import { eapiReqDecrypt } from "./crypto";
import { OS_MAP } from "./config";
import loginRefresh from "../modules/login_refresh";
import { createRequest } from "./request";

describe("平台请求协议与解析", () => {
  beforeEach(() => {
    api.fetch.mockReset().mockImplementation(async () => new Response('{"code":200}'));
    api.web.mockReset().mockResolvedValue({ status: 200, body: { code: 200 }, cookie: [] });
  });

  it("网页配置路由到公共请求层，不再经过客户端凭据和自动重试", async () => {
    const data = { id: 1 };
    const options = { client: "web" as const };
    await createRequest("/api/artist/sub", data, options);
    expect(api.web).toHaveBeenCalledWith("/api/artist/sub", data, options);
    expect(api.fetch).not.toHaveBeenCalled();
  });

  it("原收藏请求不获取反作弊凭据", async () => {
    await createRequest("/api/playlist/subscribe", { id: 1 }, { crypto: "eapi" });
    const [, init] = api.fetch.mock.calls[0];
    expect(init.headers["X-antiCheatToken"]).toBeUndefined();
    const params = new URLSearchParams(init.body);
    const decrypted = eapiReqDecrypt(params.get("params")!);
    expect(decrypted?.data).toMatchObject({ id: 1 });
    expect(decrypted?.data).not.toMatchObject({
      header: { "X-antiCheatToken": expect.anything() },
    });
  });

  it("歌单收藏请求超时后不重发写入", async () => {
    api.fetch.mockRejectedValueOnce(new DOMException("Timed out", "TimeoutError"));

    await expect(
      createRequest("/api/playlist/subscribe", { id: 1 }, { crypto: "eapi", retry: false }),
    ).rejects.toMatchObject({ response: { status: 502 } });

    expect(api.fetch).toHaveBeenCalledTimes(1);
  });

  it("weapi 请求携带官方网页头和 csrf_token，并在自定义域名时回退主域 Referer", async () => {
    await createRequest(
      "/api/album/sub",
      { id: 1 },
      { crypto: "weapi", cookie: { MUSIC_U: "u", __csrf: "csrf-token" } },
    );
    const [defaultUrl, defaultInit] = api.fetch.mock.calls[0];
    expect(defaultUrl).toBe("https://music.163.com/weapi/album/sub?csrf_token=csrf-token");
    expect(defaultInit.headers).toMatchObject({
      Origin: "https://music.163.com",
      Referer: "https://music.163.com/st/webplayer",
      "x-music-web-os": "web3",
    });

    await createRequest(
      "/api/feedback/weblog",
      { logs: "[]" },
      {
        crypto: "weapi",
        domain: "https://clientlogusf.music.163.com",
        cookie: { MUSIC_U: "u", __csrf: "csrf-token" },
      },
    );
    const [logUrl, logInit] = api.fetch.mock.calls[1];
    expect(logUrl).toBe(
      "https://clientlogusf.music.163.com/weapi/feedback/weblog?csrf_token=csrf-token",
    );
    expect(logInit.headers).toMatchObject({
      Origin: "https://music.163.com",
      Referer: "https://music.163.com/",
      "x-music-web-os": "web3",
    });
  });

  it("eapi 请求按声明的 os 匹配对应平台 User-Agent", async () => {
    const cases = [
      ["pc", "NeteaseMusicDesktop"],
      ["android", "Dalvik/"],
      ["iphone", "iPhone; iOS"],
      ["osx", "Macintosh; Intel Mac OS X"],
      ["linux", "X11; Linux"],
    ] as const;
    for (const [os, expectedUa] of cases) {
      api.fetch.mockClear();
      await createRequest("/api/playlist/detail", { id: 1 }, { crypto: "eapi", cookie: { os } });
      const [, init] = api.fetch.mock.calls[0];
      expect(init.headers["User-Agent"]).toContain(expectedUa);
    }
  });

  const linuxIdentities: Record<string, string>[] = [
    { ...OS_MAP.linux, osver: "Linux 7.3.9" },
    ...(process.platform === "linux" ? [{}] : []),
  ];
  it.each(linuxIdentities)(
    "Linux 登录续期使用完整 PC 客户端标识且不修改原会话",
    async (identity) => {
      const cookie: Record<string, string> = {
        ...identity,
        MUSIC_U: "old-session",
        deviceId: "existing-device",
        NMTID: "test-nmtid",
      };
      const original = { ...cookie };
      const response = new Response('{"code":200}');
      // 浏览器测试环境会屏蔽 Set-Cookie，模拟 Node 主进程的响应头读取
      Object.defineProperty(response.headers, "getSetCookie", {
        value: () => ["MUSIC_U=renewed-session; Path=/"],
      });
      api.fetch.mockResolvedValueOnce(response);

      const renewed = await loginRefresh({ cookie }, createRequest);
      const [url, init] = api.fetch.mock.calls[0];
      const params = new URLSearchParams(init.body);
      expect(url).toBe("https://interfacepc.music.163.com/eapi/login/token/refresh");
      expect(eapiReqDecrypt(params.get("params")!)?.data).toMatchObject({
        header: {
          ...OS_MAP.pc,
          MUSIC_U: "old-session",
          deviceId: "existing-device",
          NMTID: "test-nmtid",
        },
      });
      expect(init.headers["User-Agent"]).toContain("NeteaseMusicDesktop");
      expect(init.headers.Cookie).toContain("os=pc");
      expect(renewed.body.cookie).toContain("MUSIC_U=renewed-session");
      expect(cookie).toEqual(original);
      expect(api.warn).not.toHaveBeenCalled();

      await createRequest("/api/playlist/detail", { id: 1 }, { cookie });
      expect(api.fetch.mock.calls[1][1].headers.Cookie).toContain("os=linux");
    },
  );

  it("非 Linux 登录续期保持原客户端标识；无 MUSIC_U 时记录不含凭据的警告", async () => {
    const cookie = { ...OS_MAP.osx, MUSIC_U: "test-session" };
    const result = await loginRefresh({ cookie }, createRequest);
    const [, init] = api.fetch.mock.calls[0];
    const params = new URLSearchParams(init.body);
    expect(eapiReqDecrypt(params.get("params")!)?.data).toMatchObject({ header: OS_MAP.osx });
    expect(result.cookie).toEqual([]);
    expect(result.body.cookie).toBe("");
    expect(api.warn).toHaveBeenCalledExactlyOnceWith("登录续期未下发 MUSIC_U");
  });

  it("HTTP 200 的 HTML 错误页面不能伪装为成功响应", async () => {
    api.fetch.mockResolvedValueOnce(new Response("<html>gateway error</html>"));
    await expect(createRequest("/api/playlist/detail", { id: 1 }, {})).rejects.toMatchObject({
      response: { status: 502, body: { code: 502 } },
    });
  });

  it("加密响应无法解包时不能返回业务成功", async () => {
    api.fetch.mockResolvedValueOnce(new Response("invalid encrypted body"));
    await expect(
      createRequest("/api/playlist/detail", { id: 1 }, { e_r: true }),
    ).rejects.toMatchObject({ response: { status: 502, body: { code: 502 } } });
  });

  it("有效加密 JSON 响应正常解包", async () => {
    const cipher = createCipheriv("aes-128-ecb", Buffer.from("e82ckenh8dichen8"), null);
    const encrypted = Buffer.concat([cipher.update('{"code":200,"ids":[1]}'), cipher.final()]);
    api.fetch.mockResolvedValueOnce(new Response(encrypted));
    await expect(createRequest("/api/song", {}, { e_r: true })).resolves.toMatchObject({
      status: 200,
      body: { code: 200, ids: [1] },
    });
  });
});
