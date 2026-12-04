import { mkdtempSync, mkdirSync, rmSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  isPackaged: true,
  exePath: "",
  defaultUserData: "",
  currentUserData: "",
}));

vi.mock("electron", () => ({
  app: {
    get isPackaged() {
      return state.isPackaged;
    },
    getPath: (name: string) => {
      if (name === "exe") return state.exePath;
      if (name === "userData") return state.currentUserData;
      return state.defaultUserData;
    },
    setPath: (name: string, value: string) => {
      if (name === "userData") state.currentUserData = value;
    },
  },
}));

describe("便携模式路径解析", () => {
  let tempRoot: string;
  const originalPlatform = process.platform;

  beforeEach(() => {
    vi.resetModules();
    delete process.env.SPLAYER_PORTABLE;
    tempRoot = mkdtempSync(path.join(tmpdir(), "splayer-portable-"));
    state.isPackaged = true;
    state.exePath = path.join(tempRoot, "SPlayer-Next.exe");
    state.defaultUserData = path.join(tempRoot, "AppData");
    state.currentUserData = state.defaultUserData;
    Object.defineProperty(process, "platform", { value: "win32", configurable: true });
  });

  afterEach(() => {
    Object.defineProperty(process, "platform", { value: originalPlatform, configurable: true });
    delete process.env.SPLAYER_PORTABLE;
    rmSync(tempRoot, { recursive: true, force: true });
  });

  it("无哨兵时不启用便携模式也不在 exe 同级创建 UserData", async () => {
    const mod = await import("./paths");
    expect(mod.isPortableMode).toBe(false);
    expect(process.env.SPLAYER_PORTABLE).toBeUndefined();
    expect(state.currentUserData).toBe(state.defaultUserData);
    expect(existsSync(path.join(tempRoot, "UserData"))).toBe(false);
  });

  it("存在 .portable 哨兵时启用便携模式并创建 UserData 目录", async () => {
    writeFileSync(path.join(tempRoot, ".portable"), "");
    const mod = await import("./paths");
    const expected = path.join(tempRoot, "UserData");
    expect(mod.isPortableMode).toBe(true);
    expect(process.env.SPLAYER_PORTABLE).toBe("1");
    expect(state.currentUserData).toBe(expected);
    expect(mod.dataRoot).toBe(path.join(expected, "app-data"));
    expect(existsSync(expected)).toBe(true);
  });

  it("存在 UserData 目录时自动启用便携模式", async () => {
    const expected = path.join(tempRoot, "UserData");
    mkdirSync(expected);
    const mod = await import("./paths");
    expect(mod.isPortableMode).toBe(true);
    expect(process.env.SPLAYER_PORTABLE).toBe("1");
    expect(state.currentUserData).toBe(expected);
  });

  it("未打包环境即使有哨兵也不启用便携模式", async () => {
    state.isPackaged = false;
    writeFileSync(path.join(tempRoot, ".portable"), "");
    const mod = await import("./paths");
    expect(mod.isPortableMode).toBe(false);
    expect(state.currentUserData).toBe(state.defaultUserData);
  });
});
