import { PLATFORM_SHORT_NAME } from "@shared/types/platform";
import type { Track } from "@shared/types/player";
import { isKGCloudTrack } from "@shared/utils/platform/kugou";
import type { ContentScope } from "@/types/collection";
import { useAccountStore } from "@/stores/account";
import { toast } from "@/composables/useToast";

/**
 * 添加到歌单选择器
 * 在线歌曲未登录时拦截并提示，不打开弹窗
 */
export const usePlaylistPicker = () => {
  const accounts = useAccountStore();
  const { t } = useI18n();

  /** 弹窗开关 */
  const open = ref(false);
  /** 待添加曲目 */
  const tracks = shallowRef<Track[]>([]);
  /** 本地 / 在线 */
  const mode = ref<ContentScope>("local");

  /**
   * 打开添加到歌单弹窗
   * @param items - 待添加曲目，仅允许同一来源
   */
  const openPicker = (items: Track[]): void => {
    if (items.length === 0) return;
    const source = items[0].source;
    if (
      !accounts.supportsPlaylistAdd(source) ||
      items.some((item) => item.source !== source || isKGCloudTrack(item))
    )
      return;
    const scope: ContentScope = source === "local" ? "local" : "online";
    const library = accounts.getLibrary(source);
    if (scope === "online" && library && !library.isLoggedIn) {
      toast.warning(t("liked.toast.needLogin", { name: PLATFORM_SHORT_NAME[library.provider] }));
      return;
    }
    tracks.value = items;
    mode.value = scope;
    open.value = true;
  };

  return { open, tracks, mode, openPicker, supportsPlaylistAdd: accounts.supportsPlaylistAdd };
};
