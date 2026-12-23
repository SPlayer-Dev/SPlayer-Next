import type { Ref } from "vue";
import type { Track } from "@shared/types/player";
import { platformAdapters } from "@/services/platform";
import { useMediaStore } from "@/stores/media";
import { useSettingsStore } from "@/stores/settings";
import { useStatusStore } from "@/stores/status";

interface CoverVideo {
  key: string;
  src: string;
}

export interface CoverArtwork {
  trackKey: string;
  src?: string;
  fallback?: string;
  video?: CoverVideo;
}

/** 按注册顺序向支持动态封面的平台查询，由各平台自行判断是否匹配 */
const resolveOnlineCover = async (track: Track): Promise<string | null> => {
  for (const { motionCover } of platformAdapters) {
    if (!motionCover) continue;
    const url = await motionCover(track).catch(() => null);
    if (url) return url;
  }
  return null;
};

/** 布局切换时复用当前曲目的本地高清封面，切歌时淘汰 */
const originalCover = shallowRef<{ key: string; src: string } | null>(null);

/**
 * 按当前曲目提供全屏播放器的静态封面与可用的动态封面
 * @param active - 播放器是否展开并处于前台
 * @returns 当前图片、可用视频和视频失败回退
 */
export const useCoverArtwork = (active: Readonly<Ref<boolean>>) => {
  const media = useMediaStore();
  const settings = useSettingsStore();
  const status = useStatusStore();
  const track = computed(() => media.track ?? status.currentTrack);
  const trackKey = computed(() => {
    const current = track.value;
    return current
      ? JSON.stringify([current.source, current.serverId, current.plugin?.pluginId, current.id])
      : "";
  });
  const poster = computed<CoverArtwork>(() => ({
    trackKey: trackKey.value,
    src:
      (originalCover.value?.key === trackKey.value ? originalCover.value.src : undefined) ??
      (track.value?.coverOriginal || track.value?.cover),
    fallback: track.value?.cover,
  }));

  watch(
    [active, trackKey, () => status.trackLoading],
    async ([visible, key, loading], _, onCleanup) => {
      if (originalCover.value && originalCover.value.key !== key) originalCover.value = null;
      if (
        !visible ||
        loading ||
        track.value?.source !== "local" ||
        originalCover.value?.key === key
      ) {
        return;
      }
      let current = true;
      onCleanup(() => (current = false));
      const result = await window.api.player.getCoverRaw().catch(() => null);
      if (current && result?.success && result.data)
        originalCover.value = { key, src: result.data };
    },
    { immediate: true },
  );

  const videoKey = computed(() => {
    const source = settings.player.motionCoverSource;
    return source === "off" || !trackKey.value ? "" : JSON.stringify([trackKey.value, source]);
  });
  const resolvedVideo = shallowRef<{ key: string; src: string | null } | null>(null);
  const video = computed<CoverVideo | undefined>(() => {
    const result = resolvedVideo.value;
    return result?.key === videoKey.value && result.src
      ? { key: result.key, src: result.src }
      : undefined;
  });

  watch(
    [active, videoKey, () => status.trackLoading],
    async ([visible, key, loading]) => {
      const source = settings.player.motionCoverSource;
      const current = track.value;
      if (
        !visible ||
        loading ||
        !key ||
        !current ||
        source === "off" ||
        resolvedVideo.value?.key === key
      ) {
        return;
      }
      const request = { key, src: null };
      resolvedVideo.value = request;
      const raw = toRaw(current);
      // AM 优先时先查缓存，未命中则后台下载，已有平台视频不中途替换
      if (source === "amFirst") {
        const cached = await window.api.motionCover.resolveAm(raw, true).catch(() => null);
        if (resolvedVideo.value !== request) return;
        if (cached) {
          resolvedVideo.value = { key, src: cached };
          return;
        }
      }
      const am =
        source === "am" || source === "amFirst"
          ? window.api.motionCover.resolveAm(raw).catch(() => null)
          : null;
      const online =
        source === "platform" || source === "amFirst" ? await resolveOnlineCover(raw) : null;
      const src = online ?? (await am);
      if (resolvedVideo.value === request) resolvedVideo.value = { key, src };
    },
    { immediate: true },
  );

  watch(
    () => status.isPlayerExpanded,
    (expanded) => {
      if (!expanded) resolvedVideo.value = null;
    },
  );

  /**
   * 停用无法播放的当前视频，保留同曲目的静态封面
   * @param failed - 发生错误或未能及时解码的视频
   */
  const rejectVideo = (failed: CoverVideo): void => {
    if (failed.key === video.value?.key && failed.src === video.value.src) {
      resolvedVideo.value = { key: failed.key, src: null };
    }
  };

  return { poster, video, rejectVideo };
};
