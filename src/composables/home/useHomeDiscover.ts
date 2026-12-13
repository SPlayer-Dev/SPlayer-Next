import { useAccountStore } from "@/stores/account";

/** 首页展示跟随 NCM 账号切换，推荐缓存由账号中心管理 */
export const useHomeDiscover = () => {
  const { t } = useI18n();
  const user = useAccountStore().netease;
  const { recommendPlaylists, radarPlaylists, artists, newAlbums } = toRefs(user.discover);
  const { load } = user.discover;

  /** 推荐歌单标题 */
  const recommendTitle = computed(() =>
    user.isLoggedIn ? t("home.recommend.title") : t("home.recommend.titleGuest"),
  );
  /** 推荐歌单副标题 */
  const recommendSubtitle = computed(() =>
    user.isLoggedIn ? t("home.recommend.subtitle") : t("home.recommend.subtitleGuest"),
  );

  watch(
    () => user.session,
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
