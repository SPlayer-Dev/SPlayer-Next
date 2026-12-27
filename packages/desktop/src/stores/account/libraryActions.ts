import type { AccountPlaylist, Playlist, Track } from "@splayer/sdk";
import type { LibraryContext, Collections } from "./library";
import type { LikedTracks } from "./likedTracks";
import type { FavoriteKind } from "./types";

/**
 * 绑定当前账号可用的写入操作，写请求不重放，状态不明时只回读
 * @param context - 当前平台与账号会话
 * @param collections - 可刷新和核对的歌单及收藏
 * @param likes - 当前账号的红心和曲目快照
 * @returns 启用的动作及会话清理入口
 */
export const createLibraryActions = (
  context: LibraryContext,
  collections: Collections,
  likes: LikedTracks,
) => {
  const { adapter, profile, session } = context;
  const { playlists, albums, artists, supported, refresh } = collections;
  const writing = new Set<string>();
  let queue: Promise<void> = Promise.resolve();

  /**
   * 修改前核对账号与已有列表，避免向无权编辑的歌单提交
   * @param id - 当前页面的公开歌单标识
   * @param allowLiked - 是否只编辑喜欢歌单的成员
   * @returns 已确认可编辑的个人歌单
   */
  const editable = (id: string, allowLiked = false): AccountPlaylist => {
    const item = playlists.value.find((row) => row.id === id && !row.subscribed);
    if (
      !item ||
      (item.liked ? !allowLiked : item.editable === false) ||
      (item.accountRef && item.accountRef.userId !== profile.value?.userId)
    )
      throw new Error("歌单不可编辑");
    return item;
  };

  /**
   * 同一资源只允许一次提交，平台状态延迟时有界回读
   * @param kind - 对应的列表分类
   * @param id - 资源标识
   * @param submit - 仅执行一次的写入
   * @param matches - 读取结果是否与期望一致
   */
  const change = async (
    kind: FavoriteKind,
    id: string,
    submit: (userId: string, signal: AbortSignal) => Promise<void>,
    matches: (signal: AbortSignal) => boolean | Promise<boolean>,
  ): Promise<void> => {
    const userId = profile.value?.userId;
    const signal = session.value;
    const key = kind + ":" + id;
    if (!userId || writing.has(key)) throw new Error("当前操作不可用");
    writing.add(key);
    try {
      await collections.pending(kind);
      signal.throwIfAborted();
      if (collections.status(kind) !== "ready") throw new Error("请先刷新收藏列表");
      if (await matches(signal)) return;
      signal.throwIfAborted();
      let failure: unknown;
      try {
        await submit(userId, signal);
      } catch (error) {
        failure = error;
      }
      signal.throwIfAborted();
      await collections.pending(kind);
      for (const delay of [0, 500, 1500, 2500]) {
        if (delay) await new Promise((resolve) => setTimeout(resolve, delay));
        signal.throwIfAborted();
        await refresh(kind);
        signal.throwIfAborted();
        try {
          if (await matches(signal)) return;
        } catch (error) {
          signal.throwIfAborted();
          failure ??= error;
        }
      }
      throw failure ?? new Error("平台暂未确认更改，请刷新后查看");
    } finally {
      if (!signal.aborted) writing.delete(key);
    }
  };

  /**
   * 只有同时提供列表和写入方法时才开放对应操作
   * @param kind - 回读时使用的资源类型
   * @param method - 本次操作实际调用的业务方法
   * @returns 按资源标识提交并核实结果的操作
   */
  const subscription = (
    kind: FavoriteKind,
    method:
      | "library.subscribePlaylist"
      | "library.subscribeAlbum"
      | "library.subscribeArtist"
      | "library.followArtist",
  ) => {
    if (!supported[kind] || !adapter.has(method)) return undefined;
    /**
     * 读取当前账号的收藏记录
     * @param id - 公开资源标识
     * @returns 当前收藏的资源和可能存在的私有记录标识
     */
    const find = (id: string) =>
      kind === "artist"
        ? artists.value.find((row) => row.id === id)
        : kind === "album"
          ? albums.value.find((row) => row.id === id)
          : playlists.value.find((row) => row.id === id && row.subscribed);
    return (id: string, subscribed: boolean) =>
      change(
        kind,
        id,
        async (userId, signal) => {
          const item = find(id);
          const subscriptionId = item && "subscriptionId" in item ? item.subscriptionId : undefined;
          await adapter.invoke(method, { userId, id, subscribed, subscriptionId }, { signal });
        },
        () => !!find(id) === subscribed,
      );
  };

  /**
   * 新建后从账号列表中获取可用于导航的公开歌单
   * @param name - 歌单名称
   * @param privateList - 是否仅自己可见
   * @returns 已确认归属的完整歌单
   */
  const createPlaylist = async (name: string, privateList: boolean): Promise<Playlist> => {
    let createdId: string | undefined;
    let created: AccountPlaylist | undefined;
    await change(
      "playlist",
      "",
      async (userId, signal) => {
        createdId = (
          await adapter.invoke("library.create", { userId, name, privateList }, { signal })
        ).id;
      },
      () => {
        if (!createdId) return false;
        created = playlists.value.find(
          (p) => !p.subscribed && (p.accountRef?.id ?? p.id) === createdId,
        );
        return !!created;
      },
    );
    if (!created) throw new Error("平台未返回新建歌单");
    return created;
  };

  /**
   * 平台可提供独立详情以核对摘要中省略的歌单简介
   * @param id - 公开歌单标识
   * @param data - 期望的名称和简介
   * @returns 经回读确认的修改
   */
  const updatePlaylist = (
    id: string,
    data: Pick<Playlist, "name" | "description">,
  ): Promise<void> =>
    change(
      "playlist",
      id,
      (_, signal) =>
        adapter.invoke("library.edit", { playlist: editable(id), ...data }, { signal }),
      async (signal) => {
        const item = editable(id);
        if (item.name !== data.name) return false;
        const info = adapter.has("library.info")
          ? await adapter.invoke("library.info", { playlist: item }, { signal })
          : item;
        return info.name === data.name && (info.description ?? "") === (data.description ?? "");
      },
    );

  /**
   * 删除后按公开标识核对歌单是否仍存在
   * @param id - 目标歌单
   * @returns 经列表确认的删除
   */
  const deletePlaylist = (id: string): Promise<void> =>
    change(
      "playlist",
      id,
      (_, signal) => adapter.invoke("library.delete", { playlist: editable(id) }, { signal }),
      () => !playlists.value.some((row) => row.id === id),
    );

  /**
   * 按歌单版本依次提交增删，单曲红心使用平台声明的专用能力
   * @param id - 目标歌单标识
   * @param tracks - 已选择的同平台曲目
   * @param add - 加入时为真
   * @returns 经平台确认的变更数量
   */
  const changeTracks = (id: string, tracks: Track[], add: boolean): Promise<number> => {
    const signal = session.value;
    const task = queue.then(async () => {
      signal.throwIfAborted();
      if (!tracks.length || tracks.some((track) => track.source !== adapter.id || track.ownerId))
        throw new Error("当前歌单不支持这些曲目");
      await collections.pending("playlist");
      signal.throwIfAborted();
      const item = editable(id, true);
      if (item.liked && adapter.has("library.like")) {
        const unique = new Map(tracks.map((track) => [track.id, track]));
        try {
          for (const track of unique.values()) {
            signal.throwIfAborted();
            await likes.setLike(track, add);
          }
          return unique.size;
        } finally {
          if (!signal.aborted) await refresh("playlist");
          if (!signal.aborted && likes.requested) void likes.sync(true);
        }
      }
      try {
        const result = await adapter.invoke(
          "library.change",
          {
            playlist: item,
            tracks,
            add,
            cachedTracks: item.liked ? likes.cached : undefined,
          },
          { signal },
        );
        signal.throwIfAborted();
        if (!result.changed) return 0;
        if (item.liked) likes.cancelSync();
        await collections.pending("playlist");
        signal.throwIfAborted();
        if (
          item.liked &&
          item.accountRef &&
          result.tracks &&
          result.revision !== undefined &&
          collections.liked.value === item
        ) {
          collections.updateLiked(item, result.revision, result.count ?? result.tracks.length);
          likes.saveList(result.tracks);
        } else {
          await refresh("playlist");
          if (!signal.aborted && item.liked) await likes.sync(true);
        }
        return result.changed;
      } catch (error) {
        if (!signal.aborted && item.liked) likes.cancelSync();
        if (!signal.aborted) await refresh("playlist");
        if (!signal.aborted && item.liked) await likes.sync(true);
        throw error;
      }
    });
    queue = task.then(
      () => {},
      () => {},
    );
    return task;
  };

  /**
   * 红心点击只覆盖当前曲目的展示值，失败或切换身份后不会污染缓存
   * @param track - 需要切换喜欢状态的曲目
   * @returns 是否完成了当前账号的操作
   */
  const toggleLike = async (track: Track): Promise<boolean> => {
    if (
      !profile.value ||
      track.source !== adapter.id ||
      track.ownerId ||
      likes.isLikePending(track)
    )
      return false;
    const signal = session.value;
    const add = !likes.isLiked(track);
    if (adapter.has("library.like")) {
      try {
        await likes.setLike(track, add);
        if (!signal.aborted && likes.requested) void likes.sync(true);
        return !signal.aborted;
      } catch {
        return false;
      }
    }
    const id = collections.liked.value?.id;
    if (!id) return false;
    likes.mark(track, add);
    try {
      await changeTracks(id, [track], add);
    } catch {
      return false;
    } finally {
      if (!signal.aborted) likes.mark(track);
    }
    return !signal.aborted && likes.isLiked(track) === add;
  };

  const editableTracks = supported.playlist && adapter.has("library.change");
  return {
    actions: {
      toggleLike: adapter.has("library.like") || editableTracks ? toggleLike : undefined,
      createPlaylist:
        supported.playlist && adapter.has("library.create") ? createPlaylist : undefined,
      updatePlaylist:
        supported.playlist && adapter.has("library.edit") ? updatePlaylist : undefined,
      deletePlaylist:
        supported.playlist && adapter.has("library.delete") ? deletePlaylist : undefined,
      addTracksToPlaylist: editableTracks
        ? (id: string, tracks: Track[]) => changeTracks(id, tracks, true)
        : undefined,
      removeTracksFromPlaylist: editableTracks
        ? async (id: string, tracks: Track[]) => {
            await changeTracks(id, tracks, false);
          }
        : undefined,
      togglePlaylistSubscribe: subscription("playlist", "library.subscribePlaylist"),
      toggleAlbumSubscribe: subscription("album", "library.subscribeAlbum"),
      toggleArtistSubscribe: subscription("artist", "library.subscribeArtist"),
      toggleArtistFollow: subscription("artist", "library.followArtist"),
    },
    /** 换号时无需等待原会话的排队任务 */
    clear: () => {
      queue = Promise.resolve();
      writing.clear();
    },
  };
};
