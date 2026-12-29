import type { Track } from "@splayer/sdk";
import { isPrivateTrack, sameTrack } from "@shared/utils/track";
import { useMediaStore } from "@/stores/media";
import { platformAdapters } from "@/services/platform";
import { extractColorFromUrl } from "@/utils/color";

/**
 * 遍历可匹配封面的实现，云盘文件只向所属平台查询
 * @param track - 待匹配的曲目
 * @param action - 普通封面或动态封面
 * @returns 第一个可用的封面地址
 */
export const resolveOnlineCover = async (
  track: Track,
  action: "get" | "motion",
): Promise<string | null> => {
  if (isPrivateTrack(track)) return null;
  for (const platform of platformAdapters.value) {
    if (!platform.has("cover", action) || (track.cloud && track.source !== platform.id)) continue;
    for (const provider of platform.providers(track)) {
      if (!provider.capabilities.cover?.includes(action)) continue;
      const url = await platform
        .invoke("cover", action, { track }, { provider: provider.instance })
        .catch(() => null);
      if (url) return url;
    }
  }
  return null;
};

/** 竞态 token */
let currentToken = 0;

/**
 * 为当前 track 兜底封面
 * 已有封面或私人文件跳过检索，切歌后丢弃旧结果
 * @param track - 歌曲信息
 */
export const loadCoverForTrack = async (track: Track): Promise<void> => {
  const token = ++currentToken;
  if (track.cover || track.coverOriginal || track.cloud || isPrivateTrack(track)) return;
  const url = await resolveOnlineCover(track, "get");
  if (!url || token !== currentToken) return;
  const media = useMediaStore();
  if (!sameTrack(media.track, track)) return;
  media.patchCover(url);
  extractColorFromUrl(url);
};
