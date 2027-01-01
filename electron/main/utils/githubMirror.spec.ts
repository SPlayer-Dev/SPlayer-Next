import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  fetch: vi.fn(),
  config: { mode: "off", prefix: "" } as { mode: string; prefix: string },
}));

vi.mock("electron", () => ({ net: { fetch: mocks.fetch } }));
vi.mock("@main/store", () => ({
  store: { get: (key: string) => (key === "system.githubMirror" ? mocks.config : undefined) },
}));

const GITHUB_URL = "https://github.com/SPlayer-Dev/SPlayer-Next/releases.atom";

describe("GitHub 镜像线路", () => {
  beforeEach(() => {
    vi.resetModules();
    vi.clearAllMocks();
    mocks.config = { mode: "off", prefix: "" };
  });

  it("关闭镜像时只返回原始地址", async () => {
    const mirror = await import("./githubMirror");
    expect(mirror.getGithubUrls(GITHUB_URL)).toEqual([GITHUB_URL]);
    expect(mirror.getGithubUrlCandidates("https://example.com/a")).toEqual([
      { url: "https://example.com/a", prefix: "" },
    ]);
  });

  it("自动模式在所有内置镜像后回退直连，并优先复用成功线路", async () => {
    mocks.config = { mode: "auto", prefix: "" };
    const mirror = await import("./githubMirror");
    const urls = mirror.getGithubUrls(GITHUB_URL);
    expect(urls).toHaveLength(mirror.GITHUB_MIRROR_PREFIXES.length + 1);
    expect(urls[0]).toBe(`${mirror.GITHUB_MIRROR_PREFIXES[0]}${GITHUB_URL}`);
    expect(urls.at(-1)).toBe(GITHUB_URL);
    mirror.rememberGithubMirror(mirror.GITHUB_MIRROR_PREFIXES[2]);
    expect(mirror.getGithubMirrorCandidates()[0]).toBe(mirror.GITHUB_MIRROR_PREFIXES[2]);
    mirror.rememberGithubMirror("");
    expect(mirror.getGithubMirrorCandidates()[0]).toBe("");
  });

  it("自定义前缀自动补全末尾斜杠，无效前缀回退直连", async () => {
    mocks.config = { mode: "custom", prefix: " https://mirror.example/gh " };
    const mirror = await import("./githubMirror");
    expect(mirror.getGithubUrls(GITHUB_URL)).toEqual([
      `https://mirror.example/gh/${GITHUB_URL}`,
      GITHUB_URL,
    ]);
    expect(
      mirror.mirrorGithubUrl("https://example.com/file", "https://mirror.example/"),
    ).toBeNull();
    mocks.config = { mode: "custom", prefix: "not-a-url" };
    expect(mirror.getGithubUrls(GITHUB_URL)).toEqual([GITHUB_URL]);
  });

  it("拒绝带查询、片段或凭据的自定义前缀", async () => {
    const mirror = await import("./githubMirror");
    for (const prefix of [
      "https://mirror.example/?",
      "https://mirror.example/#",
      "https://user:pass@mirror.example/",
    ]) {
      mocks.config = { mode: "custom", prefix };
      expect(mirror.getGithubUrls(GITHUB_URL)).toEqual([GITHUB_URL]);
      expect(mirror.mirrorGithubUrl(GITHUB_URL, prefix)).toBeNull();
    }
  });

  it("请求失败或镜像返回错误状态时回退到下一条线路", async () => {
    mocks.config = { mode: "custom", prefix: "https://mirror.example/" };
    const mirror = await import("./githubMirror");
    const ok = new Response("ok");
    mocks.fetch.mockRejectedValueOnce(new Error("mirror down")).mockResolvedValueOnce(ok);
    const response = await mirror.fetchGithub(GITHUB_URL, {}, { timeoutMs: 1000 });
    expect(response).toBe(ok);
    expect(mocks.fetch.mock.calls[0][0]).toBe(`https://mirror.example/${GITHUB_URL}`);
    expect(mocks.fetch.mock.calls[1][0]).toBe(GITHUB_URL);
    expect(mirror.getGithubMirrorCandidates()[0]).toBe("");

    mocks.fetch
      .mockResolvedValueOnce(new Response("bad", { status: 502 }))
      .mockResolvedValueOnce(new Response("direct"));
    const fallback = await mirror.fetchGithub(GITHUB_URL, {}, { timeoutMs: 1000 });
    expect(await fallback.text()).toBe("direct");
  });

  it("全部线路失败时抛出最后一个错误", async () => {
    mocks.config = { mode: "custom", prefix: "https://mirror.example/" };
    const mirror = await import("./githubMirror");
    mocks.fetch
      .mockRejectedValueOnce(new Error("mirror"))
      .mockRejectedValueOnce(new Error("direct"));
    await expect(mirror.fetchGithub(GITHUB_URL, {}, { timeoutMs: 1000 })).rejects.toThrow("direct");
  });

  it("GitHub raw 与 api 地址会被镜像，非 GitHub 地址保持直连", async () => {
    mocks.config = { mode: "custom", prefix: "https://mirror.example/" };
    const mirror = await import("./githubMirror");
    expect(mirror.getGithubUrls("https://raw.githubusercontent.com/a/b/c")).toEqual([
      "https://mirror.example/https://raw.githubusercontent.com/a/b/c",
      "https://raw.githubusercontent.com/a/b/c",
    ]);
    expect(mirror.getGithubUrls("https://api.github.com/repos/a/b")).toEqual([
      "https://mirror.example/https://api.github.com/repos/a/b",
      "https://api.github.com/repos/a/b",
    ]);
    expect(mirror.getGithubUrls("https://hf-mirror.com/a")).toEqual(["https://hf-mirror.com/a"]);
  });

  it("带凭据的地址不会被镜像", async () => {
    mocks.config = { mode: "custom", prefix: "https://mirror.example/" };
    const mirror = await import("./githubMirror");
    const url = "https://token@github.com/SPlayer-Dev/SPlayer-Next/releases.atom";
    expect(mirror.isGithubMirrorUrl(url)).toBe(false);
    expect(mirror.getGithubUrls(url)).toEqual([url]);
  });

  it("携带敏感请求头、凭据或使用非安全方法的请求只走直连", async () => {
    mocks.config = { mode: "custom", prefix: "https://mirror.example/" };
    const mirror = await import("./githubMirror");
    const requests: RequestInit[] = [
      { headers: { Authorization: "Bearer token" } },
      { headers: { Cookie: "session=1" } },
      { method: "POST" },
      { credentials: "include" },
    ];
    for (const init of requests) {
      const ok = new Response("ok");
      mocks.fetch.mockResolvedValueOnce(ok);
      await expect(mirror.fetchGithub(GITHUB_URL, init, { timeoutMs: 1000 })).resolves.toBe(ok);
      expect(mocks.fetch.mock.calls.at(-1)?.[0]).toBe(GITHUB_URL);
      expect(mocks.fetch).toHaveBeenCalledTimes(requests.indexOf(init) + 1);
    }
  });

  it("显式重定向策略会应用到镜像线路", async () => {
    mocks.config = { mode: "custom", prefix: "https://mirror.example/" };
    const mirror = await import("./githubMirror");
    mocks.fetch.mockResolvedValue(new Response("ok"));
    await mirror.fetchGithub(GITHUB_URL, {}, { timeoutMs: 1000, redirect: "error" });
    expect(mocks.fetch.mock.calls.at(-1)?.[0]).toBe(`https://mirror.example/${GITHUB_URL}`);
    expect(mocks.fetch.mock.calls.at(-1)?.[1]).toMatchObject({ redirect: "error" });
    await mirror.fetchGithub(GITHUB_URL, { redirect: "manual" }, { timeoutMs: 1000 });
    expect(mocks.fetch.mock.calls.at(-1)?.[1]).toMatchObject({ redirect: "manual" });
  });
});
