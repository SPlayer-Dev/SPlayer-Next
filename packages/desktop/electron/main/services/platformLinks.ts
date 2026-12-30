import { getMainWindow } from "@main/window/main";

let pendingUrl: string | null = null;
let ready = false;

/**
 * 提取系统传入的自定义协议链接，具体的平台归属在插件目录就绪后确认
 * @param argv - 应用启动参数
 * @returns 第一个协议链接，普通文件和网页地址不参与唤起
 */
export const extractPlatformUrl = (argv: readonly string[]): string | null =>
  argv
    .slice(1)
    .find(
      (value) =>
        value.length <= 8192 && /^(?!https?:|file:)[a-z][a-z0-9+.-]{1,40}:\/\//i.test(value),
    ) ?? null;

/**
 * 将链接交给主窗口，冷启动时仅暂存最后一次唤起
 * @param url - 操作系统转交的原始链接
 */
export const capturePlatformUrl = (url: string): void => {
  if (!url || url.length > 8192) return;
  const contents = getMainWindow()?.webContents;
  if (ready && contents && !contents.isDestroyed() && !contents.isLoadingMainFrame()) {
    contents.send("protocol:open", url);
  } else pendingUrl = url;
};

/**
 * 主窗口监听就绪后一次性取走冷启动链接
 * @returns 尚未处理的链接
 */
export const consumePendingPlatformUrl = (): string | null => {
  ready = true;
  const value = pendingUrl;
  pendingUrl = null;
  return value;
};
