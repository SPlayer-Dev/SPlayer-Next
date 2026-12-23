import type { Ref } from "vue";
import { useDataStore } from "@/stores/data";
import { getPlatformAdapter, type Suggestion } from "@/services/platform";
import { navigateToResource, navigateToArtist, navigateToAlbum } from "@/utils/navigate";
import { toast } from "@/composables/useToast";
import { isPlatform, type Platform } from "@shared/types/platform";
import type { Track } from "@shared/types/player";
import type { LibraryQuickSearchResult } from "@shared/types/library";
import * as player from "@/core/player";
import type { SearchCommandItem, SearchCommandSection } from "@/composables/useSearchCommands";
import IconLucideMusic from "~icons/lucide/music";
import IconLucideUser from "~icons/lucide/user";
import IconLucideDisc from "~icons/lucide/disc";
import IconLucideListMusic from "~icons/lucide/list-music";
import IconLucideRepeat from "~icons/lucide/repeat";

const EMPTY_LOCAL: LibraryQuickSearchResult = { tracks: [], albums: [], artists: [] };
/** 默认视图每组展示的曲目数 */
const PLAYED_TRACK_LIMIT = 5;
/** 播放次数达到此值才算「反复聆听」，与首页一致 */
const REPEAT_PLAY_COUNT = 2;

/**
 * 搜索窗结果：在线建议与本地曲库合并分组，以及默认视图的播放记录
 * @param keyword - 去除首尾空白后的输入
 * @param platform - 当前搜索来源，插件不发起内置平台联想
 * @param close - 关闭搜索窗
 * @returns 结果分组、播放记录分组及资源跳转
 */
export const useSearchResults = (
  keyword: Ref<string>,
  platform: Ref<Platform | undefined>,
  close: () => void,
) => {
  const { t } = useI18n();
  const data = useDataStore();

  const suggest = shallowRef<(Suggestion & { source: Platform })[]>([]);
  const localResult = shallowRef<LibraryQuickSearchResult>(EMPTY_LOCAL);
  const recentTracks = shallowRef<Track[]>([]);
  const repeatTracks = shallowRef<Track[]>([]);

  /** 输入或来源变化后取消等待中的查询，并丢弃旧响应 */
  watch([keyword, platform], ([word, source], _, onCleanup) => {
    suggest.value = [];
    localResult.value = EMPTY_LOCAL;
    if (!word || word.startsWith("/")) return;
    let active = true;
    const load = source && getPlatformAdapter(source).suggest;
    const online =
      source && load
        ? setTimeout(async () => {
            try {
              const results = await load(word);
              if (active) suggest.value = results.map((item) => ({ ...item, source }));
            } catch (err) {
              if (active) console.warn("[NavSearch] suggest failed:", err);
            }
          }, 300)
        : undefined;
    const local = setTimeout(async () => {
      try {
        const res = await window.api.library.quickSearch(word);
        if (active && res.success && res.data) localResult.value = res.data;
      } catch (err) {
        if (active) console.warn("[NavSearch] local search failed:", err);
      }
    }, 150);
    onCleanup(() => {
      active = false;
      clearTimeout(online);
      clearTimeout(local);
    });
  });

  /** 拉取最近播放与反复聆听，反复聆听排除已在最近播放中的曲目 */
  const loadPlayedTracks = async (): Promise<void> => {
    try {
      // 多取一倍，给去重留余量
      const [recent, top] = await Promise.all([
        window.api.stats.getRecentTracks(PLAYED_TRACK_LIMIT),
        window.api.stats.getTopTracks(PLAYED_TRACK_LIMIT * 2),
      ]);
      const recentKeys = new Set(recent.map((track) => `${track.source}:${track.id}`));
      recentTracks.value = recent;
      repeatTracks.value = top
        .filter(
          (entry) =>
            entry.playCount >= REPEAT_PLAY_COUNT &&
            !recentKeys.has(`${entry.track.source}:${entry.track.id}`),
        )
        .slice(0, PLAYED_TRACK_LIMIT)
        .map((entry) => entry.track);
    } catch (err) {
      console.warn("[NavSearch] played tracks failed:", err);
    }
  };

  /**
   * 记录搜索历史并关闭搜索窗后执行
   * @param run - 要执行的动作
   */
  const pick = (run: () => void) => (): void => {
    if (keyword.value) data.addSearchHistory(keyword.value);
    close();
    run();
  };

  /**
   * 打开在线资源：歌曲直接播放，其余跳转详情页
   * @param kind - 资源类型
   * @param id - 资源 ID
   * @param source - 资源来源
   * @param name - 资源名称
   */
  const openResource = async (
    kind: Suggestion["kind"],
    id: string,
    source: Platform,
    name?: string,
  ): Promise<void> => {
    if (!isPlatform(source)) {
      toast.info(t("login.sourceUnavailable"));
      return;
    }
    close();
    if (kind !== "song") {
      navigateToResource({ type: kind, source, id, name });
      return;
    }
    try {
      const track = await getPlatformAdapter(source).track?.(id);
      if (track) await player.playNow(track);
    } catch (err) {
      console.warn("[NavSearch] play song failed:", err);
    }
  };

  /**
   * 曲目转为可播放的结果项
   * @param track - 曲目
   * @param idPrefix - 结果项 ID 前缀
   * @param local - 是否标记为本地结果
   * @returns 结果项
   */
  const toTrackItem = (track: Track, idPrefix: string, local: boolean): SearchCommandItem => ({
    id: `${idPrefix}-${track.id}`,
    label: track.title,
    subtitle:
      [track.artists.map((artist) => artist.name).join(" / "), track.album?.name]
        .filter(Boolean)
        .join(" · ") || undefined,
    local,
    action: pick(() =>
      player.playNow(track).catch((err) => console.warn("[NavSearch] play track failed:", err)),
    ),
  });

  /** 将带原始来源的建议转换为可执行条目 */
  const onlineItems = (kind: Suggestion["kind"]): SearchCommandItem[] =>
    suggest.value
      .filter((item) => item.kind === kind)
      .map((entry) => ({
        id: [entry.source, kind, entry.id].join("-"),
        label: entry.name,
        subtitle: entry.subtitle,
        action: pick(() => openResource(kind, entry.id, entry.source, entry.name)),
      }));

  /** 搜索结果分组：同类下本地结果在前，在线建议在后 */
  const resultSections = computed<SearchCommandSection[]>(() => {
    const { tracks, albums, artists } = localResult.value;
    return [
      {
        kind: "song",
        icon: IconLucideMusic,
        label: t("search.tabs.songs"),
        items: [
          ...tracks.map((track) => toTrackItem(track, "local-song", true)),
          ...onlineItems("song"),
        ],
      },
      {
        kind: "artist",
        icon: IconLucideUser,
        label: t("search.tabs.artists"),
        items: [
          ...artists.map<SearchCommandItem>((artist) => ({
            id: `local-artist-${artist.name}`,
            label: artist.name,
            local: true,
            action: pick(() => navigateToArtist(artist.name)),
          })),
          ...onlineItems("artist"),
        ],
      },
      {
        kind: "album",
        icon: IconLucideDisc,
        label: t("search.tabs.albums"),
        items: [
          ...albums.map<SearchCommandItem>((album) => ({
            id: `local-album-${album.name}`,
            label: album.name,
            subtitle: album.artist || undefined,
            local: true,
            action: pick(() => navigateToAlbum(album.name)),
          })),
          ...onlineItems("album"),
        ],
      },
      {
        kind: "playlist",
        icon: IconLucideListMusic,
        label: t("search.tabs.playlists"),
        items: onlineItems("playlist"),
      },
    ].filter((sec) => sec.items.length > 0);
  });

  /** 默认视图的继续聆听与反复聆听分组，无播放记录时为空 */
  const playedSections = computed<SearchCommandSection[]>(() =>
    [
      {
        kind: "recent",
        icon: IconLucideMusic,
        label: t("home.continue.continueTitle"),
        items: recentTracks.value.map((track) => toTrackItem(track, "recent", false)),
      },
      {
        kind: "repeat",
        icon: IconLucideRepeat,
        label: t("home.continue.repeatTitle"),
        items: repeatTracks.value.map((track) => toTrackItem(track, "repeat", false)),
      },
    ].filter((sec) => sec.items.length > 0),
  );

  return { resultSections, playedSections, loadPlayedTracks, openResource };
};
