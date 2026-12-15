import { afterEach, expect, it, vi } from "vitest";
import { fetchLoginStatus } from "./session";

afterEach(() => vi.unstubAllGlobals());

it.each([
  [{ anonimousUser: true }, "guest"],
  [{ id: 1 }, "unavailable"],
] as const)("NCM 资料为空时按账号标记区分游客与异常响应 %j", async (account, state) => {
  const body = { data: { code: 200, account, profile: null } };
  vi.stubGlobal("api", { apis: { call: vi.fn().mockResolvedValue({ ok: true, body }) } });
  expect(await fetchLoginStatus()).toEqual({ state });
});
