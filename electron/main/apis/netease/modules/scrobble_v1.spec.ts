import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ records: vi.fn(), upload: vi.fn() }));
vi.mock("../core/ncbl", () => ({
  buildCookieStr: () => "",
  buildMetaJson: () => ({}),
  buildRecords: mocks.records,
  doUpload: mocks.upload,
  extractContext: () => ({
    app: { channel: "netease" },
    auth: { token: "test-token", vipType: "" },
  }),
}));

import scrobble from "./scrobble_v1";

describe("NCBL 心动模式推荐算法", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.records.mockReturnValue(new Uint8Array());
    mocks.upload.mockResolvedValue({ success: true, fileName: "test", payload: new Uint8Array() });
  });

  it.each(["Alg_Heart", undefined])("传入算法 %s 时构建两类日志并保留喜欢歌单来源", async (alg) => {
    const response = await scrobble(
      { id: 123, time: 30, total: 180, sourceid: "456", sourceType: "list", alg },
      vi.fn(),
    );
    expect(response.status).toBe(200);
    expect(mocks.records).toHaveBeenCalledTimes(2);
    for (const [records] of mocks.records.mock.calls) {
      expect(records[0].data).toMatchObject({
        id: "123",
        alg: alg ?? "",
        sourceId: "456",
        sourcetype: "list",
      });
    }
    expect(mocks.upload).toHaveBeenCalledTimes(2);
  });
});
