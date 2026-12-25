import { describe, expect, it, vi } from "vitest";
import { API_DOMAIN, OS_MAP } from "../core/config";
import type { RequestFn } from "../core/types";
import {
  PRIVATE_MESSAGE_MODULE_NAMES,
  msg_private,
  msg_private_history,
  msg_private_send,
  msg_unread_clean,
  privateMessageModules,
} from "./private_message";
import { together_invite_send } from "./listen_together";

const makeRequestMock = () =>
  vi.fn<RequestFn>().mockResolvedValue({ status: 200, body: { code: 200 }, cookie: [] });

describe("NCM private message eapi modules", () => {
  it("导出全部 4 个私信模块", () => {
    expect(PRIVATE_MESSAGE_MODULE_NAMES).toHaveLength(4);
    for (const name of PRIVATE_MESSAGE_MODULE_NAMES) {
      expect(typeof privateMessageModules[name]).toBe("function");
    }
  });

  it("读写接口分别配置正确路径、参数与重试策略", async () => {
    const request = makeRequestMock();

    await msg_private({ offset: 30, limit: 20, cookie: { MUSIC_U: "u" } }, request);
    expect(request).toHaveBeenLastCalledWith(
      "/api/msg/private/users",
      { offset: 30, limit: 20, total: "true" },
      expect.objectContaining({
        crypto: "eapi",
        domain: API_DOMAIN,
        cookie: expect.objectContaining({ MUSIC_U: "u", ...OS_MAP.android }),
      }),
    );

    await msg_private_history({ userId: "42", limit: 30, time: 1700000000000 }, request);
    expect(request).toHaveBeenLastCalledWith(
      "/api/msg/private/history",
      { userId: "42", limit: 30, time: 1700000000000, total: "true" },
      expect.not.objectContaining({ retry: false }),
    );

    await msg_private_send({ userId: "42", msg: "hello" }, request);
    expect(request).toHaveBeenLastCalledWith(
      "/api/msg/private/send",
      { type: "text", msg: "hello", userIds: "[42]" },
      expect.objectContaining({ retry: false }),
    );

    await msg_private_send({ userId: "42", type: "song", songId: "123", msg: "听听这首" }, request);
    expect(request).toHaveBeenLastCalledWith(
      "/api/msg/private/send",
      { type: "song", msg: "听听这首", userIds: "[42]", id: "123" },
      expect.objectContaining({ retry: false }),
    );

    await msg_unread_clean({ userId: "42" }, request);
    expect(request).toHaveBeenLastCalledWith(
      "/api/communication/msg/unread/count/clean",
      { userId: "42" },
      expect.objectContaining({ retry: false }),
    );

    await together_invite_send({ roomId: "room-1", acceptorId: "42" }, request);
    expect(request).toHaveBeenLastCalledWith(
      "/api/listen/together/invite/message/send",
      { roomId: "room-1", acceptorId: "42" },
      expect.objectContaining({ domain: API_DOMAIN, retry: false }),
    );
  });
});
