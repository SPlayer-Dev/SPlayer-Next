import { createCipheriv } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({ fetch: vi.fn(), web: vi.fn() }));
vi.mock("@main/utils/proxy", () => ({ fetchWithProxy: api.fetch }));
vi.mock("./webClient", () => ({ requestWithWebClient: api.web }));
vi.mock("./device", () => ({ getAnonymousToken: () => "", getDeviceId: () => "device" }));

import { eapiReqDecrypt } from "./crypto";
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

  it("eapi 客户端日志使用 clientlog 域名并写入 osx 身份", async () => {
    await createRequest(
      "/api/feedback/weblog",
      { logs: "[]" },
      {
        crypto: "eapi",
        domain: "https://clientlog.music.163.com",
        cookie: {
          MUSIC_U: "listener",
          __csrf: "token",
          os: "osx",
          appver: "3.1.10.5100",
          osver: "15.5",
          channel: "netease",
        },
      },
    );
    const [url, init] = api.fetch.mock.calls[0];
    expect(url).toBe("https://clientlog.music.163.com/eapi/feedback/weblog");
    expect(init.headers["Cookie"]).toContain("MUSIC_U=listener");
    expect(init.headers["Cookie"]).toContain("os=osx");
    expect(init.headers["Cookie"]).toContain("appver=3.1.10.5100");
    expect(init.headers["Cookie"]).toContain("osver=15.5");
    expect(init.headers["Cookie"]).toContain("channel=netease");
    const params = new URLSearchParams(init.body);
    const decrypted = eapiReqDecrypt(params.get("params")!);
    expect(decrypted?.data).toMatchObject({
      logs: "[]",
      header: {
        MUSIC_U: "listener",
        os: "osx",
        appver: "3.1.10.5100",
        osver: "15.5",
        channel: "netease",
      },
    });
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
