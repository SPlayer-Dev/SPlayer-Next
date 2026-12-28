import { beforeEach, describe, expect, it, vi } from "vitest";

interface MockProtocol {
  handle: ReturnType<typeof vi.fn>;
  isProtocolHandled: ReturnType<typeof vi.fn>;
  registerSchemesAsPrivileged: ReturnType<typeof vi.fn>;
}

const mocks = vi.hoisted(() => ({
  globalProtocol: null as unknown as MockProtocol,
  partitionProtocols: new Map<string, MockProtocol>(),
  debugLog: vi.fn(),
}));

const createMockProtocol = (): MockProtocol => {
  const handled = new Set<string>();
  return {
    handle: vi.fn((scheme: string) => {
      if (handled.has(scheme)) throw new Error(`Failed to register protocol: ${scheme}`);
      handled.add(scheme);
    }),
    isProtocolHandled: vi.fn((scheme: string) => handled.has(scheme)),
    registerSchemesAsPrivileged: vi.fn(),
  };
};

vi.mock("electron", () => ({
  net: { fetch: vi.fn() },
  protocol: new Proxy(
    {},
    {
      get(_target, prop) {
        return mocks.globalProtocol[prop as keyof MockProtocol];
      },
    },
  ),
  session: {
    fromPartition: (partition: string) => {
      let proto = mocks.partitionProtocols.get(partition);
      if (!proto) {
        proto = createMockProtocol();
        mocks.partitionProtocols.set(partition, proto);
      }
      return { protocol: proto };
    },
  },
}));

vi.mock("./config", () => ({ getAppCacheDir: () => "/tmp/splayer-cache" }));
vi.mock("@main/utils/logger", () => ({
  coreLog: { debug: mocks.debugLog, warn: vi.fn(), error: vi.fn() },
  streamingLog: { warn: vi.fn(), debug: mocks.debugLog },
}));
vi.mock("@main/services/streaming/connection", () => ({ withStreamingAdapter: vi.fn() }));

describe("自定义协议防重注册", () => {
  beforeEach(() => {
    vi.resetModules();
    vi.clearAllMocks();
    mocks.globalProtocol = createMockProtocol();
    mocks.partitionProtocols.clear();
  });

  it("重复注册 cache:// 与 streaming-cover:// 时跳过，不同 partition 互不影响", async () => {
    const { handleCacheProtocol, handleCacheProtocolOnPartition, MAIN_PARTITION } =
      await import("./protocol");
    const { registerStreamingCoverProtocol } =
      await import("@main/services/streaming/coverProtocol");

    handleCacheProtocol();
    handleCacheProtocol();
    handleCacheProtocolOnPartition(MAIN_PARTITION);
    handleCacheProtocolOnPartition(MAIN_PARTITION);
    handleCacheProtocolOnPartition("persist:other");
    registerStreamingCoverProtocol();
    registerStreamingCoverProtocol();

    expect(mocks.globalProtocol.handle).toHaveBeenCalledTimes(2);
    expect(mocks.partitionProtocols.get(MAIN_PARTITION)?.handle).toHaveBeenCalledTimes(2);
    expect(mocks.partitionProtocols.get("persist:other")?.handle).toHaveBeenCalledTimes(1);
  });
});
