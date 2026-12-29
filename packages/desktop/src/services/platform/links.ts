import type { PlatformLink, ShareTarget } from "@splayer/sdk";
import { findLinkProvider } from "@shared/utils/platformLink";
import * as player from "@/core/player";
import { navigateToResource } from "@/utils/navigate";
import { getPlatformAdapter, platformAdapters, type PlatformAdapter } from "./index";
import { loadTrack } from "./resources";

/**
 * 从分享文案提取链接，避免将整段文案发给关键词联想
 * @param text - 输入框内容
 * @returns 候选地址，即便尚无平台接管也避免将其作为搜索词发送
 */
export const extractLink = (text: string): string | undefined => {
  const match = text.match(/(?:^|[^a-z0-9+._@-])([a-z][a-z0-9+.-]{0,40}:\/\/[^\s<>"，。！？]*)/i);
  if (match) return match[1];
  const bare = text.match(
    /(?:^|[^a-z0-9+._@-])((?:[a-z0-9-]{1,63}\.)+[a-z]{2,63}\/[^\s<>"，。！？]*)/i,
  );
  return bare ? "https://" + bare[1] : undefined;
};

/**
 * 仅向链接所属平台查询资源类型和标识，预览时不获取曲目或触发跳转
 * @param provider - 声明了对应域名或协议的平台
 * @param url - 从分享文案或系统唤起中取得的地址
 * @param signal - 输入变化或搜索窗关闭时取消解析
 * @returns 平台识别的资源，未识别时返回空
 */
export const parsePlatformLink = async (
  provider: PlatformAdapter,
  url: string,
  signal?: AbortSignal,
): Promise<PlatformLink | null> => {
  try {
    return await provider.invoke("link", "parse", { url }, { signal });
  } catch (error) {
    if (!signal?.aborted) console.warn("[platform] 无法解析平台链接", error);
    return null;
  }
};

/**
 * 复用搜索联想和分享链接的导航逻辑，避免进入不受支持的详情页
 * @param source - 目标平台标识
 * @param target - 资源标识和类型
 * @param name - 搜索联想提供的资源名
 * @returns 是否已开始播放或进入详情页
 */
export const openPlatformResource = async (
  source: string,
  target: PlatformLink,
  name?: string,
): Promise<boolean> => {
  const { type, id } = target;
  try {
    if (type === "song") {
      const track = await loadTrack(source, id);
      if (!track) return false;
      await player.playNow(track);
      return true;
    }
    return navigateToResource({ type, id, source, name });
  } catch (error) {
    console.warn("[platform] 无法打开平台资源", error);
    return false;
  }
};

/**
 * 系统唤起时直接解析并打开资源
 * @param url - 系统传入的协议地址
 * @returns 地址是否已被处理
 */
export const handlePlatformLink = async (url: string): Promise<boolean> => {
  const provider = findLinkProvider(url, platformAdapters.value);
  if (!provider) return false;
  const target = await parsePlatformLink(provider, url);
  return !!target && openPlatformResource(provider.id, target);
};

/**
 * 仅在用户选择复制时生成地址，不向平台传递完整曲目或合集
 * @param source - 资源所属平台
 * @param target - 公开资源标识
 * @returns 可分享地址，操作不可用时由剪贴板组件提示
 */
export const shareLink = async (source: string, target: ShareTarget): Promise<string | null> => {
  const provider = getPlatformAdapter(source);
  if (!provider?.has("link", "share")) return null;
  try {
    return await provider.invoke("link", "share", target);
  } catch (error) {
    console.warn("[platform] 无法生成分享链接", error);
    return null;
  }
};
