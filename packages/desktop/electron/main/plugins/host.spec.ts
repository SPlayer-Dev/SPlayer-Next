import { expect, it, vi } from "vitest";
import { dispatchHostCall } from "./host";
import type { HostCall } from "./protocol";
import type { PluginGrant } from "@splayer/sdk";

const mocks = vi.hoisted(() => ({
  open: vi.fn(),
  search: vi.fn(),
  queue: vi.fn(),
  current: vi.fn(),
}));
vi.mock("electron", () => ({ Notification: vi.fn() }));
vi.mock("./storage", () => ({}));
vi.mock("@main/services/playerControl", () => ({ playerControl: { getQueue: mocks.queue } }));
vi.mock("@main/services/nowPlaying", () => ({ lightSnapshot: mocks.current }));
vi.mock("@main/services/music", () => ({ searchOnline: mocks.search }));
vi.mock("@main/window/login", () => ({ openLoginWindow: mocks.open }));

/**
 * 模拟从已绑定插件实例发来的单次宿主请求
 * @param method - 需要验证的宿主操作
 * @param grants - 调用期间允许动态撤销的权限
 * @param platform - 当前请求绑定的平台
 * @returns 宿主处理结果
 */
const invoke = (
  method: HostCall["method"],
  grants: Map<PluginGrant, AbortController>,
  platform?: string,
) =>
  dispatchHostCall(
    {
      id: "org.demo.music",
      name: "Demo",
      platforms: [{ id: "sample", name: "Sample", capabilities: {} }],
    },
    grants,
    { kind: "host", instance: 1, requestId: 2, callId: 3, method, args: [{ platform: "sample" }] },
    new AbortController().signal,
    platform,
  );

it("禁止绕过平台归属打开登录窗口", async () => {
  await expect(invoke("web.login", new Map(), "sample")).rejects.toThrow("grant");
  await expect(
    invoke("web.login", new Map([["web", new AbortController()]]), "other"),
  ).rejects.toThrow("平台归属");
  expect(mocks.open).not.toHaveBeenCalled();
});
it("撤销再重新授权后，原有网页任务仍须关闭并丢弃结果", async () => {
  const permission = new AbortController();
  const grants = new Map<PluginGrant, AbortController>([["web", permission]]);
  const pending = Promise.withResolvers<string>();
  mocks.open.mockReturnValueOnce(pending.promise);
  const call = invoke("web.login", grants, "sample");
  expect(mocks.open).toHaveBeenCalledWith(
    "org.demo.music/sample",
    expect.anything(),
    expect.any(AbortSignal),
  );
  permission.abort(new Error("grant revoked"));
  grants.set("web", new AbortController());
  expect(mocks.open.mock.calls.at(-1)?.[2].aborted).toBe(true);
  pending.resolve("data");
  await expect(call).rejects.toThrow("grant");
});
it("在线搜索需要 search 权限，且不能递归调用自身平台", async () => {
  await expect(invoke("music.searchOnline", new Map())).rejects.toThrow("grant");
  await expect(
    invoke("music.searchOnline", new Map([["search", new AbortController()]])),
  ).rejects.toThrow("递归");
  expect(mocks.search).not.toHaveBeenCalled();
});

it("私人曲目不对插件公开，队列分页保留原位置", async () => {
  const grants = new Map<PluginGrant, AbortController>([["control", new AbortController()]]);
  const track = { id: "hidden", ownerId: "owner" };
  const queue = { tracks: [{ id: "first" }, track], total: 2, currentIndex: 1, offset: 0 };
  mocks.queue.mockResolvedValueOnce(queue);
  mocks.current.mockReturnValueOnce({ track, lyricAvailable: true, lyricLineCount: 1 });
  await expect(invoke("player.getQueue", grants)).resolves.toEqual({
    ...queue,
    tracks: [{ id: "first" }, null],
  });
  await expect(invoke("player.getNowPlaying", grants)).resolves.toMatchObject({
    track: null,
    lyricAvailable: false,
    lyricLineCount: 0,
  });
});
