export type DownloadPlatform = "Windows" | "macOS" | "Linux";
export type DownloadArch = "x64" | "ARM64";

const FORMAT_ORDER = [
  "installer",
  "dmg",
  "AppImage",
  "deb",
  "rpm",
  "pacman",
  "portable",
  "zip",
  "tar.gz",
] as const;

export interface DownloadAsset {
  fileName: string;
  extension: string;
  url: string;
  size: number;
  platform: DownloadPlatform;
  arch: DownloadArch | "universal";
  format: (typeof FORMAT_ORDER)[number];
}

const LINUX_FORMATS = [
  { suffix: ".appimage", format: "AppImage" },
  { suffix: ".deb", format: "deb" },
  { suffix: ".rpm", format: "rpm" },
  { suffix: ".pacman", format: "pacman" },
  { suffix: ".tar.gz", format: "tar.gz" },
] as const;

/**
 * 识别发布资源的平台、架构与安装包格式
 * @param name - 发布资源文件名
 * @param url - 资源下载地址
 * @param size - 资源大小
 * @returns 可下载的安装包信息，非安装包返回 null
 */
export const parseDownloadAsset = (
  name: string,
  url: string,
  size: number,
): DownloadAsset | null => {
  const lower = name.toLowerCase();
  if (lower.includes("debug")) return null;

  let arch: DownloadAsset["arch"];
  if (/-(arm64|aarch64)[.-]/.test(lower)) arch = "ARM64";
  else if (/-(x64|amd64|x86_64)[.-]/.test(lower)) arch = "x64";
  else if (lower.includes("-universal.")) arch = "universal";
  else return null;

  let platform: DownloadPlatform;
  let format: DownloadAsset["format"];
  // Windows 便携版已从单文件 EXE 改为 ZIP，必须先于 macOS 压缩包识别
  if (lower.endsWith("-portable.zip") || lower.endsWith(".exe")) {
    platform = "Windows";
    format = lower.includes("portable") ? "portable" : "installer";
  } else if (lower.endsWith(".dmg") || /-(x64|arm64|universal)\.zip$/.test(lower)) {
    platform = "macOS";
    format = lower.endsWith(".dmg") ? "dmg" : "zip";
  } else {
    const linuxFormat = LINUX_FORMATS.find((item) => lower.endsWith(item.suffix));
    if (!linuxFormat) return null;
    platform = "Linux";
    format = linuxFormat.format;
  }

  const extension = format === "tar.gz" ? ".tar.gz" : name.slice(name.lastIndexOf("."));
  return { fileName: name, extension, url, size, platform, arch, format };
};

/**
 * 将同一安装方式的不同架构放在一行，x64 在前
 * @param assets - 当前版本的全部安装包
 * @param platform - 操作系统
 * @returns 按安装方式排列的下载行
 */
export const groupPlatformAssets = (assets: DownloadAsset[], platform: DownloadPlatform) =>
  FORMAT_ORDER.map((format) => ({
    format,
    files: assets
      .filter((asset) => asset.platform === platform && asset.format === format)
      .sort((a, b) => Number(b.arch === "x64") - Number(a.arch === "x64")),
  })).filter((row) => row.files.length);

/**
 * 匹配快捷下载，无法判断 Linux 发行版时优先推荐 AppImage
 * @param assets - 当前版本的全部安装包
 * @param device - 浏览器识别的设备
 * @returns 与设备匹配的安装方式，不回退到其他架构
 */
export const selectRecommendedAssets = (
  assets: DownloadAsset[],
  { platform, arch }: DownloadDevice,
): DownloadAsset[] => {
  if (!platform || !arch) return [];
  return assets
    .filter(
      (asset) => asset.platform === platform && (asset.arch === arch || asset.arch === "universal"),
    )
    .sort((a, b) => FORMAT_ORDER.indexOf(a.format) - FORMAT_ORDER.indexOf(b.format))
    .slice(0, platform === "Linux" ? 1 : 2);
};

export interface DeviceHints {
  architecture?: string;
  bitness?: string;
}

export interface DownloadDevice {
  platform?: DownloadPlatform;
  arch?: DownloadArch;
}

/**
 * 根据浏览器暴露的设备信息预选桌面安装包，无法确认的选项交给用户
 * @param ua - 浏览器用户代理字符串
 * @param touchPoints - iPad 桌面模式会使用 Mac 标识，需结合触控能力区分
 * @param hints - 浏览器提供的处理器架构与位数
 * @returns 可确认的桌面系统和架构
 */
export const detectDownloadDevice = (
  ua: string,
  touchPoints: number,
  hints?: DeviceHints,
): DownloadDevice => {
  if (/Android|iPhone|iPad|iPod|Mobile|CrOS/i.test(ua)) return {};

  let platform: DownloadPlatform;
  if (/Windows NT/i.test(ua)) platform = "Windows";
  else if (/Macintosh/i.test(ua) && touchPoints < 2) platform = "macOS";
  else if (/Linux/i.test(ua)) platform = "Linux";
  else return {};

  if (hints?.architecture) {
    if (hints.bitness !== "64") return { platform };
    if (hints.architecture === "arm") return { platform, arch: "ARM64" };
    if (hints.architecture === "x86") return { platform, arch: "x64" };
    return { platform };
  }

  if (/arm64|aarch64/i.test(ua)) return { platform, arch: "ARM64" };
  // Apple 芯片上的 Safari 也会报告 Intel Mac
  if (platform !== "macOS" && /\b(x64|x86_64|amd64)\b/i.test(ua)) return { platform, arch: "x64" };
  return { platform };
};
