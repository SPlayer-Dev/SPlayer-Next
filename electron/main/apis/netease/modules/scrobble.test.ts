import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { RequestFn } from "../core/types";
import scrobble from "./scrobble";

const response = { status: 200, body: { code: 200, data: "success" }, cookie: [] };

/** 校验请求固定使用 NCM 客户端日志出口与 macOS 身份 */
const assertLogRequest = (
  options: Parameters<RequestFn>[2],
  cookie: Record<string, string>,
): void => {
  assert.equal(options.client, undefined);
  assert.equal(options.crypto, "eapi");
  assert.equal(options.domain, "https://clientlog.music.163.com");
  assert.equal(options.retry, false);
  assert.deepEqual(options.cookie, {
    ...cookie,
    os: "osx",
    appver: "3.1.10.5100",
    osver: "15.5",
    channel: "netease",
  });
};

describe("NCM 播放日志", () => {
  it("开始播放把 startPlay 映射为 startplay 并写入最近播放", async () => {
    let count = 0;
    const cookie = { MUSIC_U: "listener", __csrf: "token" };
    const request: RequestFn = async (path, data, options) => {
      count++;
      assert.equal(path, "/api/feedback/weblog");
      assertLogRequest(options, cookie);
      assert.deepEqual(JSON.parse(String(data.logs)), [
        {
          action: "startplay",
          json: {
            id: "123",
            type: "song",
            mainsite: "1",
            mainsiteWeb: "1",
            content: "id=456",
          },
        },
      ]);
      return response;
    };

    assert.equal(
      await scrobble(
        {
          id: "123",
          action: "startPlay",
          sourceid: "456",
          source: "list",
          resourceType: "song",
          cookie,
        },
        request,
      ),
      response,
    );
    assert.equal(count, 1);
  });

  it("结束播放发送带时长、来源和 playend 的 play 日志", async () => {
    let count = 0;
    const cookie = { MUSIC_U: "listener", __csrf: "token" };
    const request: RequestFn = async (path, data, options) => {
      count++;
      assert.equal(path, "/api/feedback/weblog");
      assertLogRequest(options, cookie);
      assert.deepEqual(JSON.parse(String(data.logs)), [
        {
          action: "play",
          json: {
            id: "123",
            type: "song",
            wifi: 0,
            download: 0,
            time: 256,
            end: "playend",
            source: "list",
            sourceId: "456",
            mainsite: "1",
            mainsiteWeb: "1",
            content: "id=456",
          },
        },
      ]);
      return response;
    };

    assert.equal(
      await scrobble(
        {
          id: "123",
          action: "play",
          time: 256,
          sourceid: "456",
          source: "list",
          resourceType: "song",
          cookie,
        },
        request,
      ),
      response,
    );
    assert.equal(count, 1);
  });

  it("播客开始动作映射为 startplay 并把来源映射为 djradio", async () => {
    const actions: string[] = [];
    const request: RequestFn = async (_path, data) => {
      const [entry] = JSON.parse(String(data.logs));
      actions.push(entry.action);
      if (entry.action === "startplay") {
        assert.deepEqual(entry.json, {
          id: "3081133072",
          type: "dj",
          mainsite: "1",
          mainsiteWeb: "1",
          content: "id=9988",
        });
      } else {
        assert.equal(entry.json.type, "dj");
        assert.equal(entry.json.source, "djradio");
        assert.equal(entry.json.sourceId, "9988");
      }
      return response;
    };

    await scrobble(
      {
        id: "3081133072",
        action: "startPlay",
        resourceType: "dj",
        source: "radio",
        sourceid: "9988",
        cookie: { MUSIC_U: "listener" },
      },
      request,
    );
    await scrobble(
      {
        id: "3081133072",
        action: "play",
        time: 10,
        resourceType: "dj",
        source: "radio",
        sourceid: "9988",
        cookie: { MUSIC_U: "listener" },
      },
      request,
    );
    assert.deepEqual(actions, ["startplay", "play"]);
  });

  it("业务响应原样返回，不将失败包装为成功", async () => {
    const failure = { status: 502, body: { code: 502, msg: "拒绝" }, cookie: [] };
    assert.equal(await scrobble({ id: 123, time: 90 }, async () => failure), failure);
  });

  it("开始日志无需时长，结束日志必须携带有效的实际时长", async () => {
    let count = 0;
    const request: RequestFn = async () => {
      count++;
      return response;
    };
    for (const query of [
      { id: "0", time: 1 },
      { id: 123, action: "wrong" },
      { id: 123, action: "startplay" },
      ...[0, -1, Infinity, NaN].map((time) => ({ id: 123, time })),
    ]) {
      assert.equal((await scrobble(query, request)).status, 400);
    }
    assert.equal(count, 0);
    assert.equal((await scrobble({ id: 123, action: "startPlay" }, request)).status, 200);
    assert.equal(count, 1);
  });
});
