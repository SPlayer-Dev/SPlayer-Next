/** NCM 一起听的长连接只在当前账号房间内存活，失败时由会话继续轮询 */
import type { WebSocket } from "undici";
import type { TogetherPush } from "@shared/types/together";
import {
  isRecord,
  parseReportedPlay,
  readChatRoomId,
  readUser,
} from "@shared/utils/togetherProtocol";

const CHAT_TOPIC = "chatroom_msg_im_notice_new";
const MAX_FRAME = 512 * 1024;
const RECENT_IDS = 512;
const CONNECT_TIMEOUT_MS = 12_000;

interface PushDependencies {
  getLink: (signal: AbortSignal) => Promise<unknown>;
  open: (url: string) => Promise<WebSocket>;
  notify: (event: TogetherPush) => void;
}

/** 只在受信任的 NCM 域名上建立加密连接，连接地址可能带短期票据 */
const validLink = (raw: unknown): raw is string => {
  if (typeof raw !== "string" || raw.length > 8192) return false;
  try {
    const url = new URL(raw);
    return (
      url.protocol === "wss:" &&
      !url.username &&
      !url.password &&
      !url.hash &&
      /(^|\.)music\.(163\.com|126\.net)$/.test(url.hostname)
    );
  } catch {
    return false;
  }
};

/** 将外层消息、业务扩展和聊天室内容分别解码，任何一层损坏都只丢弃该帧 */
const record = (value: unknown): Record<string, unknown> | null => {
  if (typeof value === "string") {
    if (value.length > MAX_FRAME) return null;
    try {
      value = JSON.parse(value);
    } catch {
      return null;
    }
  }
  return isRecord(value) ? value : null;
};

/** 兼容聊天室的 attach 与直接 content 两种封装，禁止转发原始消息 */
const parseRoomEvent = (data: unknown, chatRoomId: string): TogetherPush | null => {
  const ext = record(data);
  if (ext?.bizType !== "listen_together") return null;
  const room = record(ext.content);
  if (!room || readChatRoomId(room.roomid) !== chatRoomId) return null;
  const envelope = room.attach ? record(room.attach) : room;
  const payload = record(envelope?.content);
  if (!payload) return null;
  switch (payload.type) {
    case 20000: {
      const play = parseReportedPlay(payload.content);
      // 原版有时仅在业务外层附带用户编号，不能据此认定播放指令来自本机
      return play?.target && play.serverSeq && (play.userId || readUser(ext.userId))
        ? { kind: "play", play }
        : { kind: "sync" };
    }
    case 20001:
      return { kind: "queue" };
    case 20002:
      return { kind: "members" };
    case 20003:
      return { kind: "ended" };
    case 20006:
    case 20011:
    case 20012:
      return { kind: "privilege" };
    case 20008: {
      const ignored = record(payload.content)?.ignoreUserIds;
      if (!Array.isArray(ignored) || ignored.length > 32) return null;
      const ids = ignored.map(readUser);
      if (ids.some((id) => !id)) return null;
      return { kind: "heartbeat", ignoreUserIds: ids as string[] };
    }
    default:
      return null;
  }
};

/** 每个订阅使用独立的计时器、去重集合和取消信号，重连不会复用旧地址 */
export class TogetherPushClient {
  private readonly stop = new AbortController();
  private lookup: AbortController | null = null;
  private socket: WebSocket | null = null;
  private readonly seen = new Set<string>();
  private heartbeat: ReturnType<typeof setInterval> | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private unanswered = 0;
  private retries = 0;
  private retryLimit = 5;
  private generation = 0;

  /** 订阅范围固定，切换房间时销毁整个实例 */
  constructor(
    private readonly chatRoomId: string,
    private readonly deps: PushDependencies,
  ) {}

  /** 启动连接，重复启动和已取消的订阅不会再次连接 */
  public start(): void {
    if (this.generation || this.stop.signal.aborted) return;
    void this.connect();
  }

  /** 离房、窗口销毁或账号切换时释放在途请求与套接字 */
  public close(): void {
    this.stop.abort();
    this.release();
    this.seen.clear();
  }

  /** 丢弃旧回调，避免清理触发的 close 事件误启动重连 */
  private release(): void {
    this.generation++;
    this.lookup?.abort();
    this.lookup = null;
    if (this.heartbeat) clearInterval(this.heartbeat);
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.heartbeat = null;
    this.unanswered = 0;
    const ws = this.socket;
    this.socket = null;
    if (ws) {
      ws.onclose = ws.onerror = ws.onopen = ws.onmessage = null;
      ws.close();
    }
  }

  /** 使用服务端下发的心跳和重连上限，轮换可用地址 */
  private async connect(): Promise<void> {
    const gen = ++this.generation;
    this.timer = setTimeout(() => this.retry(gen), CONNECT_TIMEOUT_MS);
    try {
      this.lookup = new AbortController();
      const info = await this.deps.getLink(AbortSignal.any([this.lookup.signal, this.stop.signal]));
      if (gen !== this.generation) return;
      this.lookup = null;
      if (!isRecord(info) || !Array.isArray(info.linkAddress)) return this.retry(gen);
      if (
        typeof info.maxRetryCount === "number" &&
        Number.isInteger(info.maxRetryCount) &&
        info.maxRetryCount >= 0
      )
        this.retryLimit = Math.min(10, info.maxRetryCount);
      const urls = info.linkAddress.slice(0, 16).filter(validLink);
      const seconds = info.heartbeatIntervalSeconds;
      if (
        !urls.length ||
        typeof seconds !== "number" ||
        !Number.isFinite(seconds) ||
        seconds < 1 ||
        seconds > 3600
      )
        return this.retry(gen);
      const ws = await this.deps.open(urls[this.retries % urls.length]);
      if (gen !== this.generation) {
        ws.close();
        return;
      }
      this.socket = ws;
      ws.onclose = ws.onerror = () => this.retry(gen);
      ws.onopen = () => {
        if (gen !== this.generation) return;
        if (this.timer) clearTimeout(this.timer);
        this.timer = null;
        this.heartbeat = setInterval(() => {
          if (gen !== this.generation) return;
          if (this.unanswered >= 3) return this.retry(gen);
          this.unanswered++;
          this.send({ type: "HEARTBEAT", topic: "system", data: "Ping" });
        }, seconds * 1000);
        this.deps.notify({ kind: "online" });
      };
      ws.onmessage = ({ data }) => {
        if (gen === this.generation && typeof data === "string") this.receive(data);
      };
    } catch {
      // 不能记录握手错误原文，其中可能包含带签名的 URL
      this.retry(gen);
    }
  }

  /** 失败后指数退避；只有收到有效响应才重置次数，防止握手后断开形成忙循环 */
  private retry(gen: number): void {
    if (gen !== this.generation || this.stop.signal.aborted) return;
    this.release();
    this.deps.notify({ kind: "offline" });
    if (this.retries >= this.retryLimit || this.stop.signal.aborted) return;
    const delay = Math.min(60_000, 1000 * 2 ** this.retries++);
    this.timer = setTimeout(() => void this.connect(), delay);
  }

  /** 仅发送连接保活和已收消息的传输确认 */
  private send(frame: Record<string, unknown>): boolean {
    if (!this.socket || this.socket.readyState !== 1) return false;
    try {
      this.socket.send(JSON.stringify(frame));
      return true;
    } catch {
      this.retry(this.generation);
      return false;
    }
  }

  /** 重复消息仍需回执，播放和房间业务事件只分发一次 */
  private receive(data: string): void {
    const frame = record(data);
    if (!frame) return;
    if (frame.type === "HEARTBEAT") {
      this.unanswered = this.retries = 0;
      return;
    }
    if (frame.topic !== CHAT_TOPIC) return;
    const id = frame.id;
    if (
      !(typeof id === "string" && id.length && id.length <= 256) &&
      !(typeof id === "number" && Number.isSafeInteger(id) && id >= 0)
    )
      return;
    const event = parseRoomEvent(frame.data, this.chatRoomId);
    if (!event) return;
    if (!this.send({ type: "ACK", topic: CHAT_TOPIC, data: { ackMsgId: id } })) return;
    this.retries = 0;
    const key = String(id);
    if (this.seen.has(key)) return;
    this.seen.add(key);
    if (this.seen.size > RECENT_IDS) this.seen.delete(this.seen.values().next().value!);
    this.deps.notify(event);
  }
}
