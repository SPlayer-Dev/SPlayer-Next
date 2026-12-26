import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { nextTick, reactive } from "vue";
import { createPinia, setActivePinia } from "pinia";
import { usePrivateMessageStore } from "./privateMessage";

const user = reactive<{ profile: { userId: number } | null }>({ profile: null });
const call = vi.fn();

vi.mock("@/stores/user", () => ({ useUserStore: () => user }));
vi.mock("@/composables/useToast", () => ({ toast: { warning: vi.fn(), success: vi.fn() } }));
vi.mock("@/i18n", () => ({ default: { global: { t: (key: string) => key } } }));

const inbox = {
  ok: true,
  status: 200,
  body: {
    code: 200,
    newMsgCount: 1,
    msgs: [
      {
        fromUser: { userId: 123, nickname: "A 的联系人" },
        toUser: { userId: 101 },
        lastMsg: { msg: "A 的会话预览" },
        newMsgCount: 1,
      },
    ],
  },
};
const history = {
  ok: true,
  status: 200,
  body: {
    code: 200,
    msgs: [
      {
        fromUser: { userId: 123 },
        toUser: { userId: 101 },
        time: 1000,
        msg: { msg: "A 的私信正文" },
      },
    ],
  },
};

beforeEach(() => {
  setActivePinia(createPinia());
  user.profile = { userId: 101 };
  call.mockReset();
  vi.stubGlobal("api", { apis: { call } });
});
afterEach(() => {
  vi.unstubAllGlobals();
});

describe("审查复现 · 私信", () => {
  it("直接切换到另一个已登录账号时，清除前一个账号的会话及正文", async () => {
    const dm = usePrivateMessageStore();
    call
      .mockResolvedValueOnce(inbox)
      .mockResolvedValueOnce(history)
      .mockResolvedValue({ ok: true, body: { code: 200 } });
    await dm.loadConversations();
    await dm.selectPeer("123");
    expect(dm.selectedThread?.items[0].text).toBe("A 的私信正文");
    user.profile = { userId: 202 };
    await nextTick();
    expect(dm.selectedThread?.items.map((m) => m.text) ?? []).toEqual([]);
    expect(dm.conversations).toEqual([]);
  });

  it("退出后登录新账号，旧请求迟到时不能把旧私信预览写进收件箱", async () => {
    const dm = usePrivateMessageStore();
    const pending = Promise.withResolvers<typeof inbox>();
    call.mockReturnValueOnce(pending.promise);
    const initial = dm.loadConversations();
    user.profile = null;
    await nextTick();
    user.profile = { userId: 202 };
    await nextTick();
    call.mockResolvedValueOnce({ ok: true, status: 200, body: { code: 200, msgs: [] } });
    await dm.loadConversations();
    pending.resolve(inbox);
    await initial;
    expect(dm.conversations.map((c) => c.preview)).toEqual([]);
    expect(dm.totalUnread).toBe(0);
  });

  it("传输成功但业务码为 400 时，不能把文字私信报告为发送成功", async () => {
    const dm = usePrivateMessageStore();
    call.mockResolvedValue({ ok: true, status: 200, body: { code: 400, msg: "请求参数错误" } });
    const success = await dm.sendText("123", "测试消息");
    expect(call).toHaveBeenCalledWith(
      "netease",
      "msg_private_send",
      expect.objectContaining({ userId: "123" }),
    );
    expect(success).toBe(false);
  });
});

describe("私信请求并发与业务结果", () => {
  it("同一账号重新登录后，迟到的发送结果不能刷新会话或解锁当前发送", async () => {
    const dm = usePrivateMessageStore();
    const first = Promise.withResolvers<unknown>();
    const second = Promise.withResolvers<unknown>();
    call.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
    const previous = dm.sendText("123", "旧消息");
    user.profile = null;
    user.profile = { userId: 101 };
    const current = dm.sendText("123", "新消息");
    first.resolve({ ok: true, body: { code: 200 } });
    expect(await previous).toBe(false);
    expect(dm.sending).toBe(true);
    expect(call).toHaveBeenCalledTimes(2);
    second.resolve({ ok: true, body: { code: 400 } });
    expect(await current).toBe(false);
    expect(dm.sending).toBe(false);
  });

  it("顶栏与收件箱共享请求，过期的聊天记录不清除新账号未读", async () => {
    const dm = usePrivateMessageStore();
    const pending = Promise.withResolvers<typeof history>();
    call.mockResolvedValueOnce(inbox).mockReturnValueOnce(pending.promise);
    await Promise.all([dm.loadConversations(), dm.loadConversations()]);
    expect(call).toHaveBeenCalledTimes(1);
    const previous = dm.selectPeer("123");
    user.profile = { userId: 202 };
    call.mockResolvedValueOnce(inbox);
    await dm.loadConversations();
    pending.resolve(history);
    await previous;
    expect(dm.selectedThread).toBeNull();
    expect(dm.totalUnread).toBe(1);
    expect(call).toHaveBeenCalledTimes(3);
  });

  it("分享与邀请均检查业务结果，成功邀请仍能发送", async () => {
    const dm = usePrivateMessageStore();
    call
      .mockResolvedValueOnce({ ok: true, body: { code: 502 } })
      .mockResolvedValueOnce({ ok: true, body: { code: 200, data: { result: false } } })
      .mockResolvedValueOnce({ ok: true, body: { code: 200, data: { code: 400 } } })
      .mockResolvedValueOnce({ ok: true, body: { code: 200, data: { result: true } } });
    expect(await dm.sendSong("123", "10")).toBe(false);
    expect(await dm.sendTogetherInvite("room", "123")).toBe(false);
    expect(await dm.sendTogetherInvite("room", "123")).toBe(false);
    expect(await dm.sendTogetherInvite("room", "123")).toBe(true);
  });
});
