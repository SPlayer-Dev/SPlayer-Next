import { describe, expect, it, vi } from "vitest";
import type { TogetherApi, TogetherCallResult } from "@/apis/together/netease";
import type { TogetherPrivilege } from "@shared/types/together";
import { TogetherPrivileges } from "./privileges";

const denied: TogetherPrivilege = { songId: "1", access: "blocked", reason: "vip" };
const trial: TogetherPrivilege = {
  songId: "2",
  access: "trial",
  startMs: 20_000,
  endMs: 50_000,
  localTrial: true,
};
const allowed: TogetherPrivilege = { songId: "3", access: "full" };
const ok = (...privileges: TogetherPrivilege[]): TogetherCallResult => ({
  outcome: "acknowledged",
  error: "none",
  privileges,
});
const setup = () => {
  let now = 1_000;
  let allow = true;
  const getPrivileges = vi
    .fn<NonNullable<TogetherApi["getPrivileges"]>>()
    .mockResolvedValue(ok(denied, trial, allowed));
  const p = new TogetherPrivileges(
    { getPrivileges },
    () => now,
    () => allow,
  );
  return {
    p,
    getPrivileges,
    advance: (ms: number) => {
      now += ms;
    },
    disable: () => {
      allow = false;
    },
  };
};
const ids = ["1", "2", "3"];
describe("共同权限快照", () => {
  it("按成员及去重列表合并在途查询，缓存过期前不重复查", async () => {
    const { p, getPrivileges, advance } = setup();
    expect(p.refresh("10", "10", ids)).toBeNull();
    expect(p.refresh("10", "", ids)).toBeNull();
    const request = p.refresh("10", "20", [...ids, "3"]);
    expect(p.refresh("10", "20", ids)).toBe(request);
    expect(p.preloadAccess("1")).toBe("unknown");
    await request;
    expect(getPrivileges).toHaveBeenCalledWith("20", ids, "10");
    expect(p.summary()).toMatchObject({ state: "ready", unavailable: 1, trials: 1 });
    advance(29_999);
    expect(p.refresh("10", "20", ids)).toBeNull();
    expect(getPrivileges).toHaveBeenCalledTimes(1);
    advance(1);
    expect(p.preloadAccess("3")).toBe("unknown");
    await p.refresh("10", "20", ids);
    expect(getPrivileges).toHaveBeenCalledTimes(2);
    p.invalidate();
    await p.refresh("10", "20", ids);
    expect(getPrivileges).toHaveBeenCalledTimes(3);
  });

  it("超时或返回缺项时保留已知限制，短暂退避后补查", async () => {
    const { p, getPrivileges, advance } = setup();
    await p.refresh("10", "20", ids);
    p.invalidate();
    getPrivileges.mockRejectedValueOnce(new Error("timeout")).mockResolvedValueOnce(ok(allowed));
    await p.refresh("10", "20", ids);
    expect(p.summary().state).toBe("unknown");
    expect(p.canPlay("1")).toBe(false);
    expect(p.preloadAccess("3")).toBe("unknown");
    expect(p.refresh("10", "20", ids)).toBeNull();
    advance(8000);
    await p.refresh("10", "20", ids);
    expect(p.canPlay("1")).toBe(false);
    expect(p.trial("2")).toEqual(trial);
    expect(p.summary().state).toBe("unknown");
    advance(8000);
    await p.refresh("10", "20", ids);
    expect(p.summary().state).toBe("ready");
  });

  it.each(["peer", "queue", "leave", "notice"])("旧权限响应不能覆盖更新后的 %s", async (change) => {
    const { p, getPrivileges } = setup();
    const first = Promise.withResolvers<TogetherCallResult>();
    getPrivileges.mockReturnValueOnce(first.promise);
    const pending = p.refresh("10", "20", ids);
    if (change === "leave") p.reset();
    else {
      if (change === "notice") p.invalidate();
      await p.refresh("10", change === "peer" ? "30" : "20", change === "queue" ? ["1", "2"] : ids);
    }
    first.resolve(ok({ songId: "1", access: "full" }));
    await pending;
    expect(p.summary().state).toBe(change === "leave" ? "solo" : "ready");
    expect(p.canPlay("1")).toBe(change === "leave");
  });

  it("试听段只在片段源进行偏移，端点和设置变动即时生效", async () => {
    const { p, disable } = setup();
    await p.refresh("10", "20", ids);
    expect(p.toRoom("2", 4_500, true)).toBe(24_500);
    expect(p.toRoom("2", 24_500, false)).toBe(24_500);
    expect(p.toLocal("2", 24_500, true)).toBe(4_500);
    expect(p.toLocal("2", 24_500, false)).toBe(24_500);
    expect(p.toLocal("2", 0, false)).toBe(20_000);
    expect(p.toLocal("2", 60_000, true)).toBe(29_999);
    expect(p.preloadAccess("2")).toBe("trial");
    expect(p.select(ids, "1")).toBe("2");
    expect(p.select(ids, "1", -1)).toBe("3");
    disable();
    expect(p.select(ids, "1")).toBe("3");
    expect(p.select(["1", "2"], "1")).toBeNull();
    expect(p.trial("2")).toBeNull();
    expect(p.preloadAccess("2")).toBe("blocked");
  });
});
