import { useAccountStore } from "@/stores/account";

/** 首页展示跟随浏览平台切换，推荐缓存由账号中心管理 */
export const useHomeDiscover = () => {
  const { t } = useI18n();
  const accounts = useAccountStore();
  const discover = computed(() => accounts.activeRecommendations?.discover);
  const recommendPlaylists = computed(() => discover.value?.recommendPlaylists ?? []);
  const radarPlaylists = computed(() => discover.value?.radarPlaylists ?? []);
  const artists = computed(() => discover.value?.artists ?? []);
  const newAlbums = computed(() => discover.value?.newAlbums ?? []);

  /** 仅加载当前平台已接入的推荐内容 */
  const load = () => discover.value?.load();

  /** 推荐歌单标题 */
  const recommendTitle = computed(() =>
    accounts.activeRecommendations?.isLoggedIn
      ? t("home.recommend.title")
      : t("home.recommend.titleGuest"),
  );
  /** 推荐歌单副标题 */
  const recommendSubtitle = computed(() =>
    accounts.activeRecommendations?.isLoggedIn
      ? t("home.recommend.subtitle")
      : t("home.recommend.subtitleGuest"),
  );

  watch(
    () => accounts.activeRecommendations?.session,
    () => void load(),
  );

  return {
    recommendPlaylists,
    recommendTitle,
    recommendSubtitle,
    radarPlaylists,
    artists,
    newAlbums,
    load,
  };
};
