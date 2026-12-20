import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  sendHostResult: vi.fn(),
  callNetease: vi.fn(),
}));
vi.mock("electron", () => ({ Notification: vi.fn() }));
vi.mock("./host-process", () => ({ pluginHost: mocks }));
vi.mock("./net", () => ({ hostRequest: vi.fn() }));
vi.mock("./storage", () => ({
  pluginStorageGet: vi.fn(),
  pluginStorageKeys: vi.fn(),
  pluginStorageRemove: vi.fn(),
  pluginStorageSet: vi.fn(),
}));
vi.mock("@main/services/playerControl", () => ({ playerControl: {} }));
vi.mock("@main/services/nowPlaying", () => ({ lightSnapshot: vi.fn() }));
vi.mock("@main/apis/netease", () => ({ callNetease: mocks.callNetease }));
vi.mock("@main/apis/qqmusic", () => ({ callQQMusic: vi.fn() }));
vi.mock("@main/apis/kugou", () => ({ callKugou: vi.fn() }));
vi.mock("@main/services/music", () => ({}));
vi.mock("@main/utils/logger", () => ({ coreLog: { warn: vi.fn() } }));

import { dispatchHostCall } from "./host";

describe("插件调用现有平台接口", () => {
  beforeEach(() => vi.resetAllMocks());

  it.each([
    "user_playlist",
    "user_playlist_tracks",
    "user_playlist_add",
    "user_playlist_cancel",
    "user_playlist_update",
    "user_follow",
    "user_follow_artist",
  ])("插件不能借宿主登录读取 KG %s", async (name) => {
    await dispatchHostCall("plugin", () => ["api"], "call", "api.call", ["kugou", name, {}]);
    expect(mocks.sendHostResult).toHaveBeenCalledWith(
      "plugin",
      "call",
      false,
      undefined,
      expect.objectContaining({ message: "插件不能操作宿主登录或获取凭据" }),
    );
  });

  it.each([
    ["song_detail", { ids: "1" }],
    ["playlist_tracks", { op: "add", pid: "1", tracks: "2" }],
  ])("api.call 转发 %s 的参数并返回结果", async (name, params) => {
    const result = { status: 200, body: { code: 200 } };
    mocks.callNetease.mockResolvedValue(result);
    await dispatchHostCall("plugin", () => ["api"], "call", "api.call", ["netease", name, params]);
    expect(mocks.callNetease).toHaveBeenCalledWith(name, params);
    expect(mocks.sendHostResult).toHaveBeenCalledWith("plugin", "call", true, {
      ok: true,
      ...result,
    });
  });
});
