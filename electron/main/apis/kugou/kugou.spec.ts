import { createCipheriv } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cryptoMd5 } from "./core/crypto";
import { refreshKugouSession } from "./core/session";
import songUrl from "./modules/song_url";
import userDetail from "./modules/user_detail";

const mocks = vi.hoisted(() => ({
  concept: false,
  session: {} as Record<string, string>,
}));
vi.mock("@main/store", () => ({
  store: { get: () => (mocks.concept ? "concept" : "standard") },
}));
vi.mock("@main/database/sessions", () => ({
  getSessionCookies: () => ({ ...mocks.session }),
  saveSessionCookies: (_platform: string, session: Record<string, string>) => {
    mocks.session = session;
  },
}));
vi.mock("@main/utils/logger", () => ({ coreLog: { warn: vi.fn(), info: vi.fn() } }));
vi.mock("node:crypto", async (importOriginal) => ({
  ...(await importOriginal<typeof import("node:crypto")>()),
  randomBytes: (size: number) => Buffer.alloc(size, 1),
}));

beforeEach(() => {
  mocks.concept = false;
  mocks.session = {
    token: "old-token",
    userid: "42",
    guid: "test-guid",
    dfid: "test-dfid",
    tokenRefreshAt: String(Date.now()),
  };
});
afterEach(() => vi.unstubAllGlobals());

describe("KG 播放直链", () => {
  it("标准版使用登录账号的音质变体，从无损试听降到完整直链并保留 HTTP", async () => {
    const requests: string[] = [];
    const fullUrl = "http://fs.youthandroid2.kugou.com/full.ogg";
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string) => {
        const { pathname, searchParams } = new URL(input);
        expect(searchParams.get("appid")).toBe("1005");
        if (pathname === "/v2/get_res_privilege/lite") {
          return Response.json({
            data: [
              {
                relate_goods: [
                  { hash: "lossless-hash", level: 5, quality: "flac" },
                  { hash: "standard-hash", level: "2", quality: "128" },
                ],
              },
            ],
          });
        }
        expect(pathname).toBe("/v5/url");
        const candidate = searchParams.get("hash");
        requests.push(`${searchParams.get("quality")}:${candidate}`);
        return Response.json(
          candidate === "standard-hash"
            ? { url: [fullUrl], priv_status: 1 }
            : {
                data: {
                  url: ["https://example.com/preview.mp3"],
                  timeLength: "260",
                  hash_offset: { end_ms: 60_000 },
                },
              },
        );
      }),
    );
    expect(await songUrl({ hash: "base-hash", level: "lossless", durationMs: 260_000 })).toEqual({
      code: 200,
      data: { url: fullUrl, isTrial: false },
    });
    expect(requests).toEqual([
      "flac:lossless-hash",
      "flac:base-hash",
      "320:base-hash",
      "128:standard-hash",
    ]);
  });

  it("仅有试听地址时返回试听状态", async () => {
    delete mocks.session.token;
    const preview = "https://example.com/preview.mp3";
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(Response.json({ url: preview, priv_status: "0" })),
    );
    expect(await songUrl({ hash: "base-hash", level: "sq" })).toEqual({
      code: 200,
      data: { url: preview, isTrial: true },
    });
  });

  it("播放遇到失效 Token 时使用续期后的凭据重试", async () => {
    const url = "https://example.com/full.mp3";
    const tokens: Array<string | null> = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string) => {
        const { pathname, searchParams } = new URL(input);
        if (pathname === "/v2/get_res_privilege/lite") return Response.json({ data: [] });
        if (pathname === "/v5/login_by_token") {
          return Response.json({ status: 1, data: { token: "renewed-token" } });
        }
        const token = searchParams.get("token");
        tokens.push(token);
        return token === "old-token"
          ? Response.json({ error_code: 20018 })
          : Response.json({ url, priv_status: 1 });
      }),
    );
    expect(await songUrl({ hash: "base-hash", level: "sq" })).toEqual({
      code: 200,
      data: { url, isTrial: false },
    });
    expect(tokens).toEqual(["old-token", "renewed-token"]);
  });

  it("常规播放会续期超过一天的会话，续期被拒绝时仍继续解析", async () => {
    delete mocks.session.tokenRefreshAt;
    const url = "https://example.com/full.mp3";
    const requests: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string) => {
        const { pathname } = new URL(input);
        requests.push(pathname);
        if (pathname === "/v5/login_by_token") return Response.json({ status: 0 });
        if (pathname === "/v2/get_res_privilege/lite") return Response.json({ data: [] });
        return Response.json({ url, priv_status: 1 });
      }),
    );
    const params = { hash: "base-hash", level: "sq" };
    expect(await songUrl(params)).toMatchObject({ data: { url, isTrial: false } });
    expect(await songUrl(params)).toMatchObject({ data: { url, isTrial: false } });
    expect(requests).toEqual([
      "/v5/login_by_token",
      "/v2/get_res_privilege/lite",
      "/v5/url",
      "/v2/get_res_privilege/lite",
      "/v5/url",
    ]);
  });
});

describe("KG 登录续期", () => {
  it("概念版旧 Token 失效后解密续期响应并重新验证资料", async () => {
    mocks.concept = true;
    const tempKey = cryptoMd5(Buffer.alloc(8, 1).toString("hex"));
    const cipher = createCipheriv("aes-256-cbc", tempKey, tempKey.slice(-16));
    const secuParams = Buffer.concat([
      cipher.update(JSON.stringify({ token: "renewed-token", t1: "renewed-t1" })),
      cipher.final(),
    ]).toString("hex");
    const requests: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string, init: RequestInit) => {
        const { protocol, hostname, pathname, searchParams } = new URL(input);
        requests.push(pathname);
        if (pathname === "/v5/login_by_token") {
          expect(protocol).toBe("https:");
          expect(hostname).toBe("gateway.kugou.com");
          expect(new Headers(init.headers).get("x-router")).toBe("login.user.kugou.com");
          expect(searchParams.get("appid")).toBe("3116");
          expect(JSON.parse(String(init.body))).toMatchObject({
            dfid: "test-dfid",
            userid: "42",
            dev: expect.any(String),
            t1: expect.any(String),
          });
          return Response.json({ status: 1, data: { secu_params: secuParams } });
        }
        return searchParams.get("token") === "old-token"
          ? Response.json({ errcode: "20017" })
          : Response.json({ data: { userid: 42, nickname: "KG", vip_type: 1 } });
      }),
    );
    expect(await userDetail({})).toMatchObject({ loggedIn: true, profile: { nickname: "KG" } });
    expect(mocks.session).toMatchObject({ token: "renewed-token", t1: "renewed-t1" });
    expect(requests).toEqual(["/v3/get_my_info", "/v5/login_by_token", "/v3/get_my_info"]);
  });

  it("标准版登录满 24 小时后按需续期，间隔内不再请求", async () => {
    vi.spyOn(Date, "now").mockReturnValue(Date.UTC(2026, 11, 8));
    mocks.session.tokenRefreshAt = String(Date.UTC(2026, 11, 7));
    const renew = vi.fn(() => Response.json({ status: 1, data: { token: "renewed-token" } }));
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string, init: RequestInit) => {
        if (new URL(input).pathname === "/v5/login_by_token") {
          expect(JSON.parse(String(init.body))).toMatchObject({ t1: 0, t2: 0 });
          return renew();
        }
        return Response.json({ data: { userid: 42, nickname: "KG", vip_type: 1 } });
      }),
    );
    expect(await userDetail({})).toMatchObject({ loggedIn: true });
    expect(await userDetail({})).toMatchObject({ loggedIn: true });
    expect(renew).toHaveBeenCalledOnce();
  });

  it("并发续期复用请求，退出后不写回旧 Token", async () => {
    const renew = Promise.withResolvers<Response>();
    const fetch = vi.fn().mockReturnValue(renew.promise);
    vi.stubGlobal("fetch", fetch);
    const session = { ...mocks.session };
    const first = refreshKugouSession(session, false);
    const second = refreshKugouSession(session, false);
    expect(fetch).toHaveBeenCalledOnce();

    mocks.session = { dfid: "test-dfid" };
    renew.resolve(Response.json({ status: 1, data: { token: "renewed-token" } }));
    expect(await Promise.all([first, second])).toEqual([false, false]);
    expect(mocks.session).toEqual({ dfid: "test-dfid" });
  });
});
