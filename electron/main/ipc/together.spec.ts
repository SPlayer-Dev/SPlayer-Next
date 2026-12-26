// @vitest-environment node
import { EventEmitter } from "node:events";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { TogetherPush } from "@shared/types/together";
import { registerTogetherIpc } from "./together";

const state = vi.hoisted(() => ({
  main: vi.fn(),
  on: vi.fn(),
  handle: vi.fn(),
  session: vi.fn(),
  fetch: vi.fn(),
  clients: [] as Array<{
    start: ReturnType<typeof vi.fn>;
    close: ReturnType<typeof vi.fn>;
    notify: (message: TogetherPush) => void;
  }>,
}));
vi.mock("electron", () => ({ ipcMain: { on: state.on, handle: state.handle } }));
vi.mock("@main/window", () => ({ getMainWindow: state.main }));
vi.mock("@main/apis/netease", () => ({ getTogetherPushSession: state.session }));
vi.mock("@main/utils/proxy", () => ({
  fetchWithProxy: state.fetch,
  getNetworkProxyUrl: vi.fn(),
  getProxyAgent: vi.fn(),
}));
vi.mock("@main/services/togetherPush", () => ({
  TogetherPushClient: class {
    start = vi.fn();
    close = vi.fn();
    /** 只记录窗口侧分发和连接生命周期，不发起外网连接 */
    constructor(_room: string, deps: { notify: (message: TogetherPush) => void }) {
      state.clients.push({ start: this.start, close: this.close, notify: deps.notify });
    }
  },
}));
const setup = () => {
  const account = new AbortController();
  state.session.mockReturnValue({ signal: account.signal, getLink: vi.fn() });
  const sender = Object.assign(new EventEmitter(), {
    mainFrame: {},
    isDestroyed: () => false,
    send: vi.fn(),
  });
  state.main.mockReturnValue({ webContents: sender });
  const event = { sender, senderFrame: sender.mainFrame };
  registerTogetherIpc();
  const subscribe = state.on.mock.calls.find(([name]) => name === "together:subscribe")![1];
  const unsubscribe = state.on.mock.calls.find(([name]) => name === "together:unsubscribe")![1];
  const resolve = state.handle.mock.calls.find(([name]) => name === "together:resolveInvite")![1];
  return { account, sender, event, subscribe, unsubscribe, resolve };
};

describe("一起听房间主窗口订阅", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    state.clients.length = 0;
  });
  it("拒绝子帧、其他窗口、异常编号和未登录的订阅", async () => {
    const h = setup();
    for (const event of [
      { ...h.event, senderFrame: {} },
      { ...h.event, sender: { ...h.sender } },
    ]) {
      h.subscribe(event, 1, "chat");
      expect(await h.resolve(event, "aB1")).toBeNull();
    }
    h.subscribe(h.event, 0, "chat");
    h.subscribe(h.event, 1, "bad/room");
    expect(state.session).not.toHaveBeenCalled();
    expect(state.fetch).not.toHaveBeenCalled();
    state.session.mockReturnValueOnce(null);
    h.subscribe(h.event, 1, "chat");
    expect(state.clients).toHaveLength(0);
  });

  it("多次进房只投递当前订阅，旧订阅不能退订新房", () => {
    const h = setup();
    h.subscribe(h.event, 1, "A");
    h.subscribe(h.event, 2, "B");
    const [first, second] = state.clients;
    expect(first.close).toHaveBeenCalledOnce();
    h.unsubscribe(h.event, 1);
    h.unsubscribe({ ...h.event, senderFrame: {} }, 2);
    expect(second.close).not.toHaveBeenCalled();
    first.notify({ kind: "ended" });
    second.notify({ kind: "members" });
    expect(h.sender.send).toHaveBeenCalledExactlyOnceWith("together:push", {
      id: 2,
      event: { kind: "members" },
    });
    h.unsubscribe(h.event, 2);
    expect(second.close).toHaveBeenCalledOnce();
    expect(h.sender.eventNames()).toEqual([]);
  });

  it.each(["account", "destroyed", "render-process-gone", "did-start-navigation"])(
    "%s 时释放监听并丢弃旧回调",
    (kind) => {
      const h = setup();
      h.subscribe(h.event, 1, "A");
      const client = state.clients[0];
      h.sender.emit("did-start-navigation", { isMainFrame: false, isSameDocument: false });
      h.sender.emit("did-start-navigation", { isMainFrame: true, isSameDocument: true });
      expect(client.close).not.toHaveBeenCalled();
      if (kind === "account") h.account.abort();
      else h.sender.emit(kind, { isMainFrame: true, isSameDocument: false });
      h.account.abort();
      client.notify({ kind: "online" });
      expect(h.sender.send).not.toHaveBeenCalled();
      expect(client.close).toHaveBeenCalledOnce();
      expect(h.sender.eventNames()).toEqual([]);
    },
  );

  it("只取固定主机的首跳，用双人房解析器验证后仅返回房间号与邀请人", async () => {
    const h = setup();
    const url =
      "https://st.music.163.com/listen-together/share/?songId=1&roomId=room_1&inviterId=22";
    state.fetch.mockResolvedValueOnce(
      new Response(null, { status: 302, headers: { location: url } }),
    );
    expect(await h.resolve(h.event, "AbC_9")).toEqual({ roomId: "room_1", inviterId: "22" });
    expect(state.fetch).toHaveBeenCalledExactlyOnceWith(
      "https://163cn.tv/AbC_9",
      expect.objectContaining({ redirect: "manual", credentials: "omit" }),
    );
    for (const location of [
      url + "&isFLT=true",
      url.replace("/share/", "/multishare/"),
      url.replace("st.music.163.com", "example.org"),
      "http://127.0.0.1/",
      "https://163cn.tv/abc",
    ]) {
      state.fetch.mockResolvedValueOnce(new Response(null, { status: 302, headers: { location } }));
      expect(await h.resolve(h.event, "AbC_9")).toBeNull();
    }
    expect(state.fetch).toHaveBeenCalledTimes(6);
  });

  it("无效短码不产生请求，网络失败和非重定向响应不会自动加入", async () => {
    const h = setup();
    for (const code of ["abc?u=1", "/abc", "../path", "a".repeat(65), 123, "", {}]) {
      expect(await h.resolve(h.event, code)).toBeNull();
    }
    expect(state.fetch).not.toHaveBeenCalled();
    state.fetch
      .mockRejectedValueOnce(new Error("timeout"))
      .mockResolvedValueOnce(new Response(null, { status: 200 }));
    expect(await h.resolve(h.event, "abc")).toBeNull();
    expect(await h.resolve(h.event, "abc")).toBeNull();
    expect(state.session).not.toHaveBeenCalled();
  });
});
