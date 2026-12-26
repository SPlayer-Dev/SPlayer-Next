import { describe, expect, it } from "vitest";
import {
  detectDownloadDevice,
  parseDownloadAsset,
  groupPlatformAssets,
  selectRecommendedAssets,
} from "./downloadAssets";

/** 按发布资源名创建测试用安装包 */
const parse = (name: string) => parseDownloadAsset(name, `https://example.com/${name}`, 1024);

describe("parseDownloadAsset", () => {
  it.each([
    ["SPlayer-Next-1.2.1-x64-setup.exe", "Windows", "x64", "installer"],
    ["SPlayer-Next-1.2.2-nightly.1187-arm64-portable.zip", "Windows", "ARM64", "portable"],
    ["SPlayer-Next-1.0.0-portable-x64.exe", "Windows", "x64", "portable"],
    ["SPlayer-Next-1.2.2-beta.2-arm64.zip", "macOS", "ARM64", "zip"],
    ["SPlayer-Next-1.2.1-x64.dmg", "macOS", "x64", "dmg"],
    ["splayer-next-1.0.0-x64.AppImage", "Linux", "x64", "AppImage"],
    ["splayer-next-1.0.0-amd64.deb", "Linux", "x64", "deb"],
    ["splayer-next-1.0.0-aarch64.rpm", "Linux", "ARM64", "rpm"],
    ["splayer-next-1.0.0-arm64.pacman", "Linux", "ARM64", "pacman"],
    ["splayer-next-1.0.0-x86_64.tar.gz", "Linux", "x64", "tar.gz"],
  ])("识别发布资源 %s", (name, platform, arch, format) => {
    expect(parse(name)).toMatchObject({ platform, arch, format });
  });

  it.each([
    "latest-linux.yml",
    "app-x64.exe.blockmap",
    "splayer-debug-x64.zip",
    "checksums.txt",
    "splayer-ia32-setup.exe",
  ])("忽略不支持的资源 %s", (name) => {
    expect(parse(name)).toBeNull();
  });
});

describe("下载列表和设备推荐", () => {
  it("优先展示安装版，不混入其他系统和架构的同名 ZIP", () => {
    const assets = [
      "SPlayer-Next-1.2.1-x64-portable.zip",
      "SPlayer-Next-1.2.1-x64.zip",
      "SPlayer-Next-1.2.1-arm64-setup.exe",
      "SPlayer-Next-1.2.1-x64-setup.exe",
    ]
      .map(parse)
      .filter((asset) => asset !== null);
    expect(
      selectRecommendedAssets(assets, { platform: "Windows", arch: "x64" }).map(
        (asset) => asset.format,
      ),
    ).toEqual(["installer", "portable"]);
    expect(selectRecommendedAssets(assets, { platform: "macOS", arch: "ARM64" })).toEqual([]);
    expect(selectRecommendedAssets(assets, { platform: "Windows" })).toEqual([]);
  });

  it("Linux 快捷下载只推荐 AppImage，完整列表保留各架构的所有格式", () => {
    const assets = [
      "splayer-next-1.0.0-x64.deb",
      "splayer-next-1.0.0-x64.pacman",
      "splayer-next-1.0.0-arm64.AppImage",
      "splayer-next-1.0.0-x64.AppImage",
    ]
      .map(parse)
      .filter((asset) => asset !== null);

    const rows = groupPlatformAssets(assets, "Linux");
    expect(rows.map((row) => row.format)).toEqual(["AppImage", "deb", "pacman"]);
    expect(rows[0].files.map((asset) => asset.arch)).toEqual(["x64", "ARM64"]);
    expect(selectRecommendedAssets(assets, { platform: "Linux", arch: "x64" })).toEqual([
      rows[0].files[0],
    ]);
  });
});

describe("detectDownloadDevice", () => {
  it.each([
    ["Linux; Android 14", 5],
    ["iPhone; CPU iPhone OS like Mac OS X", 5],
    ["Macintosh; Intel Mac OS X", 5],
  ] as const)("移动设备不预选桌面平台 %s", (ua, touch) => {
    expect(detectDownloadDevice(ua, touch)).toEqual({});
  });

  it("不会用 Mac 的 Intel 标识推断架构", () => {
    const ua = "Macintosh; Intel Mac OS X";
    expect(detectDownloadDevice(ua, 0)).toEqual({ platform: "macOS" });
    expect(detectDownloadDevice(ua, 0, { architecture: "arm", bitness: "64" })).toEqual({
      platform: "macOS",
      arch: "ARM64",
    });
  });

  it("浏览器提供的架构优先于用户代理中的兼容标识", () => {
    const ua = "Windows NT 10.0; Win64; x64";
    expect(detectDownloadDevice(ua, 0, { architecture: "arm", bitness: "64" })).toEqual({
      platform: "Windows",
      arch: "ARM64",
    });
    expect(detectDownloadDevice(ua, 0, { architecture: "x86", bitness: "32" })).toEqual({
      platform: "Windows",
    });
  });
});
