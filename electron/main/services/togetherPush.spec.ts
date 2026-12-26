// @vitest-environment node
import { once } from "node:events";
import { afterEach, describe, expect, it, vi } from "vitest";
import { WebSocket as ClientSocket } from "undici";
type SocketMessage = Parameters<NonNullable<ClientSocket["onmessage"]>>[0];
import { WebSocketServer, type WebSocket } from "ws";
import { TogetherPushClient } from "./togetherPush";
import type { TogetherPush } from "@shared/types/together";

const info = {
  linkAddress: ["wss://push.music.163.com/room"],
  heartbeatIntervalSeconds: 5,
  maxRetryCount: 2,
};
const play = {
  commandType: "GOTO",
  clientSeq: 1,
  serverSeq: 1001,
  userId: 42,
  formerSongId: "77",
  targetSongId: "88",
  playStatus: "PLAY",
  progress: 2300,
};
const frame = (
  id: number | string,
  type: number,
  content: unknown,
  roomid: string | number = "chat",
  attach = true,
  outerUser?: number | string,
) => {
  const message = { content: { type, content } };
  const room = attach ? { roomid, attach: JSON.stringify(message) } : { roomid, ...message };
  return JSON.stringify({
    type: "MESSAGE",
    topic: "chatroom_msg_im_notice_new",
    id,
    data: JSON.stringify({
      bizType: "listen_together",
      userId: outerUser,
      content: JSON.stringify(room),
    }),
  });
};

const harness = (chatRoomId = "chat") => {
  vi.useFakeTimers();
  const socket = {
    onopen: null,
    onmessage: null,
    onclose: null,
    onerror: null,
    readyState: 1,
    close: vi.fn(),
    send: vi.fn(),
  } as unknown as ClientSocket;
  const notify = vi.fn();
  const getLink = vi.fn(async (_: AbortSignal): Promise<unknown> => info);
  const open = vi.fn(async (_: string) => socket);
  const client = new TogetherPushClient(chatRoomId, { notify, getLink, open });
  const receive = (data: string) => socket.onmessage?.call(socket, { data } as SocketMessage);
  const start = async () => {
    client.start();
    await vi.advanceTimersByTimeAsync(0);
    socket.onopen?.call(socket, new Event("open"));
  };
  return { client, socket, start, notify, getLink, open, receive };
};

describe("一起听主进程推送", () => {
  afterEach(() => vi.useRealTimers());
  it("通过本机 WebSocket 收取两种封装，重复消息重复确认但只分发一次", async () => {
    const server = new WebSocketServer({ host: "127.0.0.1", port: 0 });
    await once(server, "listening");
    const address = server.address();
    if (typeof address !== "object" || !address) throw new Error("测试服务器未监听");
    const received: TogetherPush[] = [];
    const responses: unknown[] = [];
    const client = new TogetherPushClient("chat", {
      getLink: async () => info,
      open: async () => new ClientSocket("ws://127.0.0.1:" + address.port),
      notify: (message) => received.push(message),
    });
    try {
      const connection = once(server, "connection");
      client.start();
      const [peer] = (await connection) as [WebSocket];
      peer.on("message", (raw) => responses.push(JSON.parse(raw.toString())));
      peer.send(frame(12, 20000, play, "other"));
      peer.send(frame(12, 20000, play));
      peer.send(frame(12, 20000, play));
      peer.send(frame("13", 20001, {}, "chat", false));
      await vi.waitFor(() => expect(responses).toHaveLength(3));
      expect(responses[0]).toEqual({
        type: "ACK",
        topic: "chatroom_msg_im_notice_new",
        data: { ackMsgId: 12 },
      });
      expect(responses[1]).toEqual(responses[0]);
      expect(received).toMatchObject([
        { kind: "online" },
        { kind: "play", play: { action: "GOTO", target: "88", progressMs: 2300 } },
        { kind: "queue" },
      ]);
      const closed = once(peer, "close");
      client.close();
      await closed;
    } finally {
      client.close();
      server.clients.forEach((peer) => peer.terminate());
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it.each(["PAUSE", "PLAY", "PROGRESS", "GOTO"] as const)(
    "原版 %s 仅外层带用户编号，直接分发指令但不推断发送者",
    async (commandType) => {
      const h = harness();
      await h.start();
      const content = {
        ...play,
        commandType,
        playStatus: commandType === "PAUSE" ? "PAUSE" : "PLAY",
        userId: undefined,
        triggerType: null,
      };
      h.receive(frame(1, 20000, content, "chat", true, 42));
      expect(h.notify).toHaveBeenLastCalledWith({
        kind: "play",
        play: expect.objectContaining({
          action: commandType,
          userId: "",
          target: "88",
          serverSeq: 1001,
        }),
      });
      h.receive(frame(2, 20000, content, "chat", false, "invalid"));
      h.receive(frame(3, 20000, { ...content, serverSeq: 0 }, "chat", true, 42));
      h.receive(frame(4, 20000, { ...content, userId: [] }, "chat", true, 42));
      h.receive(frame(5, 20000, content));
      expect(h.notify.mock.calls.slice(2).map(([event]) => event.kind)).toEqual([
        "sync",
        "sync",
        "sync",
        "sync",
      ]);
      h.client.close();
    },
  );

  it("消息中的数值聊天室编号匹配快照字符串，不接受相似或丢失精度的编号", async () => {
    const h = harness("101");
    await h.start();
    h.receive(frame(1, 20000, play, "0101"));
    h.receive(frame(2, 20000, play, Number.MAX_SAFE_INTEGER + 1));
    h.receive(frame(3, 20000, play, 101));
    expect(h.socket.send).toHaveBeenCalledTimes(1);
    expect(h.notify).toHaveBeenLastCalledWith(expect.objectContaining({ kind: "play" }));
    h.client.close();
  });

  it("查询地址超时后取消请求，重试成功后忽略旧结果", async () => {
    const h = harness();
    const slow = Promise.withResolvers<unknown>();
    h.getLink.mockReturnValueOnce(slow.promise);
    h.client.start();
    await vi.advanceTimersByTimeAsync(12_000);
    expect(h.getLink.mock.calls[0][0].aborted).toBe(true);
    await vi.advanceTimersByTimeAsync(1000);
    expect(h.getLink).toHaveBeenCalledTimes(2);
    slow.resolve(info);
    await vi.advanceTimersByTimeAsync(0);
    expect(h.open).toHaveBeenCalledTimes(1);
    h.client.close();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("忽略损坏、过大、其他业务和其他聊天室的消息", async () => {
    const h = harness();
    await h.start();
    for (const data of [
      "{",
      "null",
      frame(1, 20000, play, "x"),
      frame(2, 20000, play).replace("listen_together", "notice"),
      frame(3, 20013, {}),
      frame(4, 20000, "a".repeat(533_000)),
      frame(5, 20008, { ignoreUserIds: [false] }),
    ])
      h.receive(data);
    expect(h.notify).toHaveBeenCalledTimes(1);
    expect(h.socket.send).not.toHaveBeenCalled();
    h.receive(frame(7, 20000, { ...play, progress: -1 }));
    expect(h.notify).toHaveBeenLastCalledWith({ kind: "sync" });
    h.client.close();
  });

  it("只传递会话逻辑所需的成员、权限、心跳和结束通知", async () => {
    const h = harness();
    await h.start();
    for (const type of [20002, 20006, 20011, 20012, 20008, 20003])
      h.receive(frame(type, type, { ignoreUserIds: [42], irrelevant: "discard" }));
    expect(h.notify.mock.calls.map(([e]) => e)).toEqual([
      { kind: "online" },
      { kind: "members" },
      { kind: "privilege" },
      { kind: "privilege" },
      { kind: "privilege" },
      { kind: "heartbeat", ignoreUserIds: ["42"] },
      { kind: "ended" },
    ]);
    h.client.close();
  });

  it("按下发的间隔保活，收到回复重置计数，连续无回应后获取新地址", async () => {
    const h = harness();
    await h.start();
    await vi.advanceTimersByTimeAsync(15_000);
    expect(h.socket.send).toHaveBeenCalledTimes(3);
    expect(JSON.parse(vi.mocked(h.socket.send).mock.calls[0][0] as string)).toEqual({
      type: "HEARTBEAT",
      topic: "system",
      data: "Ping",
    });
    h.receive('{"type":"HEARTBEAT"}');
    await vi.advanceTimersByTimeAsync(19_999);
    expect(h.socket.close).not.toHaveBeenCalled();
    h.getLink.mockResolvedValueOnce({ ...info, linkAddress: ["wss://new.music.126.net/"] });
    await vi.advanceTimersByTimeAsync(1001);
    expect(h.notify).toHaveBeenLastCalledWith({ kind: "offline" });
    expect(h.open).toHaveBeenLastCalledWith("wss://new.music.126.net/");
    h.client.close();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("只接受服务端下发的 NCM 安全地址且有界重试", async () => {
    const h = harness();
    h.getLink.mockResolvedValue({
      ...info,
      linkAddress: [
        "ws://push.music.163.com",
        "wss://music.163.com.invalid",
        "wss://othermusic.163.com",
        "wss://user@music.163.com",
        "file:///tmp/test",
        "wss://127.0.0.1/",
      ],
    });
    await h.start();
    await vi.advanceTimersByTimeAsync(2 * 60_000);
    expect(h.open).not.toHaveBeenCalled();
    expect(h.getLink).toHaveBeenCalledTimes(3);
    expect(vi.getTimerCount()).toBe(0);
    h.client.close();
  });

  it("退房时取消取址，迟到的地址不能重新建连", async () => {
    const h = harness();
    const pending = Promise.withResolvers<unknown>();
    h.getLink.mockReturnValueOnce(pending.promise);
    h.client.start();
    h.client.close();
    expect(h.getLink.mock.calls[0][0].aborted).toBe(true);
    pending.resolve(info);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(h.open).not.toHaveBeenCalled();
  });

  it("连接超时、断线、重连失败不能无限重试，退房后丢弃旧回调", async () => {
    const h = harness();
    await h.start();
    const receive = h.socket.onmessage!.bind(h.socket);
    h.socket.onclose?.call(h.socket, {} as CloseEvent);
    await vi.advanceTimersByTimeAsync(90_000);
    expect(h.getLink).toHaveBeenCalledTimes(3);
    h.client.close();
    receive({ data: frame(1, 20003, {}) } as SocketMessage);
    expect(h.notify).not.toHaveBeenCalledWith({ kind: "ended" });
    expect(vi.getTimerCount()).toBe(0);
  });
});
