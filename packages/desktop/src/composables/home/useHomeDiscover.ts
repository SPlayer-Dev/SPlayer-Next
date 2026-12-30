import { localPlayRevision } from "@/core/player/stats";
import type { CoverItem } from "@splayer/sdk";
import type { ArtistSummary } from "@shared/types/library";
import { useAccountStore } from "@/stores/account";
import { useLibraryStore } from "@/stores/library";
import { usePlaylistStore } from "@/stores/playlist";
import { useSettingsStore } from "@/stores/settings";
import { sampleSize, shuffle } from "es-toolkit";

const ARTIST_LIMIT = 8;

/**
 * 按指定顺序保留仍在曲库的项目，空位从剩余项目中随机补齐
 * @param list - 当前曲库项目
 * @param names - 优先展示的名称
 * @param limit - 最多展示的数量
 */
const pickLocal = <T extends { name: string }>(list: T[], names: string[], limit: number) => {
  const picks: T[] = [];
  let candidates = list;
  if (names.length) {
    const remaining = new Map(list.map((item) => [item.name, item]));
    for (const name of names) {
      const item = remaining.get(name);
      if (!item) continue;
      picks.push(item);
      remaining.delete(name);
      if (picks.length === limit) return picks;
    }
    candidates = [...remaining.values()];
  }
  const count = Math.min(candidates.length, limit - picks.length);
  picks.push(...shuffle(sampleSize(candidates, count)));
  return picks;
};

/** 首页各区独立优先使用平台推荐，缺少内容时展示本地曲库 */
export const useHomeDiscover = () => {
  const { t } = useI18n();
  const accounts = useAccountStore();
  const library = useLibraryStore();
  const playlistStore = usePlaylistStore();
  const settings = useSettingsStore();
  const discover = computed(() => accounts.activeDiscover);
  const localPlaylists = computed(() => !discover.value?.recommendPlaylists.length);
  const localArtists = computed(() => !discover.value?.artists.length);
  const localAlbums = computed(() => !discover.value?.newAlbums.length);
  const recommendPlaylists = computed(() =>
    localPlaylists.value
      ? playlistStore.playlists.toSorted((a, b) => b.updateTime - a.updateTime).slice(0, 6)
      : discover.value!.recommendPlaylists,
  );
  const radarPlaylists = computed(() => discover.value?.radarPlaylists ?? []);
  const artistList = shallowRef<ArtistSummary[]>([]);
  const frequent = ref(false);
  const albumList = shallowRef<CoverItem[]>([]);
  const artists = computed(() =>
    localArtists.value
      ? artistList.value.map(({ name, cover, trackCount }) => ({
          id: name,
          title: name,
          cover: library.getArtistAvatar(name) || cover,
          trackCount,
        }))
      : discover.value!.artists,
  );
  const newAlbums = computed(() =>
    localAlbums.value ? albumList.value : discover.value!.newAlbums,
  );

  const libraryInputs = computed(() => [
    library.tracks,
    settings.system.library.minDurationMs,
    settings.system.library.hiddenFolders,
  ]);

  // 排行变化时优先重排已有卡片，仅在缺少歌手或曲库变化时读取完整列表
  let artistsCurrent = false;
  const refreshArtists = watch(
    [localArtists, libraryInputs, localPlayRevision],
    async ([enabled, inputs], [, previous], onCleanup) => {
      if (!enabled || inputs !== previous) artistsCurrent = false;
      if (!enabled) return;
      let stale = false;
      onCleanup(() => {
        stale = true;
      });
      const top = await window.api.stats.getTopArtists(50, "local");
      if (stale) return;
      const ranked = top.map((item) => item.artist.name);
      const shown = artistList.value.map((item) => item.name);
      const reuse =
        artistsCurrent &&
        shown.length > 0 &&
        ranked.slice(0, ARTIST_LIMIT).every((name) => shown.includes(name));
      const list = reuse ? artistList.value : await library.getArtistList();
      if (stale) return;
      const picks = pickLocal(list, [...ranked, ...shown], ARTIST_LIMIT);
      frequent.value = picks.length > 0 && picks.every((item) => ranked.includes(item.name));
      artistList.value = picks;
      artistsCurrent = true;
      if (!reuse && !library.initialized && picks.length) void library.loadArtistAvatars(picks);
    },
    { immediate: true },
  );

  const refreshAlbums = watch(
    [localAlbums, libraryInputs],
    async (_, __, onCleanup) => {
      if (!localAlbums.value) return;
      let stale = false;
      onCleanup(() => {
        stale = true;
      });
      const albums = await library.getAlbumList();
      if (stale) return;
      const picks = pickLocal(
        albums.filter((item) => item.name.trim()),
        albumList.value.map((item) => item.title),
        6,
      );
      albumList.value = picks.map(({ name, cover, artist, trackCount }) => ({
        id: name,
        title: name,
        cover,
        subtitle: artist,
        trackCount,
      }));
    },
    { immediate: true },
  );
  for (const refresh of [refreshArtists, refreshAlbums]) {
    onDeactivated(refresh.pause);
    onActivated(refresh.resume);
  }

  const playlistHeading = computed(() => {
    if (localPlaylists.value) {
      return { title: t("home.recommend.localTitle"), subtitle: t("home.recommend.localSubtitle") };
    }
    return discover.value?.isLoggedIn
      ? { title: t("home.recommend.title"), subtitle: t("home.recommend.subtitle") }
      : { title: t("home.recommend.titleGuest"), subtitle: t("home.recommend.subtitleGuest") };
  });

  return {
    recommendPlaylists,
    playlistHeading,
    radarPlaylists,
    artists,
    newAlbums,
    localPlaylists,
    localArtists,
    localAlbums,
    frequent,
  };
};
