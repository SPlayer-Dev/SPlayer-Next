import type { PlatformDescriptor } from "@splayer/sdk";

/**
 * 只把原始链接交给唯一声明了该域名或协议的平台
 * @param url - 保留大小写和编码的输入
 * @param platforms - 当前启用的全部平台
 * @returns 提供方，地址无效或归属不明确时返回空
 */
export const findLinkProvider = <T extends PlatformDescriptor>(
  url: string,
  platforms: readonly T[],
): T | undefined => {
  if (!url || url.length > 8192 || /[\\\s]/.test(url)) return;
  const parsed = URL.parse(url);
  if (!parsed || parsed.username || parsed.password || parsed.port) return;
  const scheme = parsed.protocol.slice(0, -1);
  const web = scheme === "https" || scheme === "http";
  const owners = platforms.filter(
    (provider) =>
      provider.capabilities.link?.includes("parse") &&
      (web
        ? provider.link?.hosts?.includes(parsed.hostname)
        : provider.link?.protocols?.includes(scheme)),
  );
  return owners.length === 1 ? owners[0] : undefined;
};
