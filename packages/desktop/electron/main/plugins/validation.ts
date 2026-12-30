import type {
  CoverItem,
  PlatformCapability,
  PlatformInput,
  PlatformProgress,
  Track,
} from "@splayer/sdk";
import type { RegisteredPlatform } from "@shared/types/plugin";
import { publicResults, results } from "./schemas";

/**
 * 在 SDK 校验参数结构后，核对请求涉及的资源、账号和当前平台声明
 * @param platform - 接收请求的主平台
 * @param action - 请求调用的能力
 * @param input - 该能力对应的业务参数
 * @param userId - 当前已确认登录的账号
 */
export const checkRequestOwner = (
  platform: RegisteredPlatform,
  action: PlatformCapability,
  input: PlatformInput<PlatformCapability>,
  userId?: string,
): void => {
  if (!input) return;
  const { id } = platform;
  const play =
    action.module === "playback" &&
    action.method === "resolve" &&
    "purpose" in input &&
    input.purpose === "play";
  /**
   * 私人曲目仅限所属账号直接播放，云盘曲目不可跨平台
   * @param track - 请求内的单曲或歌单成员
   */
  const checkOwner = (track: Track): void => {
    if (track.ownerId && (track.source !== id || track.ownerId !== userId || !play))
      throw new Error("私人曲目仅限所属账号访问");
    if (track.source === id) return;
    if (track.cloud) throw new Error("云盘曲目不参与跨平台匹配");
    if (
      action.module !== "comments" &&
      action.module !== "cover" &&
      !(action.module === "lyrics" && action.method === "get")
    )
      throw new Error("曲目与请求平台不匹配");
  };
  if ("track" in input && input.track) checkOwner(input.track);
  if ("seed" in input && input.seed) checkOwner(input.seed);
  if ("tracks" in input) input.tracks.forEach(checkOwner);
  if ("cachedTracks" in input) input.cachedTracks?.forEach(checkOwner);
  if ("liked" in input) input.liked.forEach(checkOwner);
  if ("userId" in input && input.userId !== userId) throw new Error("请求账号已切换");
  const playlist =
    "playlist" in input
      ? input.playlist
      : "accountPlaylist" in input
        ? input.accountPlaylist
        : undefined;
  if (playlist?.accountRef && playlist.accountRef.userId !== userId)
    throw new Error("请求账号已切换");
  if (
    action.module === "comments" &&
    action.method === "list" &&
    "sort" in input &&
    !platform.comments?.sorts?.includes(input.sort)
  )
    throw new Error("评论排序不可用");
};

/**
 * 单遍检查曲目并补齐来源，不复制歌单或信任插件给出的本地文件路径
 * @param value - 待接收的曲目
 * @param source - 原始请求所属的平台
 * @param ownerId - 本次云盘请求已核实的账号，公共资源不接受私人曲目
 */
const checkTrack = (value: unknown, source: string, ownerId?: string): void => {
  const item = value as Track;
  if (
    !item ||
    typeof item.id !== "string" ||
    !item.id ||
    typeof item.title !== "string" ||
    !Number.isFinite(item.duration) ||
    item.duration < 0 ||
    !Array.isArray(item.artists) ||
    !item.artists.every((artist) => typeof artist?.name === "string") ||
    (item.album !== undefined && typeof item.album?.name !== "string") ||
    (item.libraryKeys !== undefined &&
      (!Array.isArray(item.libraryKeys) ||
        !item.libraryKeys.every((key) => typeof key === "string"))) ||
    (item.ownerId !== undefined && (!ownerId || item.ownerId !== ownerId))
  )
    throw new Error("平台返回了无效曲目");
  item.source = source;
  delete item.path;
  delete item.cuePath;
  delete item.cueAudioPath;
  delete item.cueStartMs;
  delete item.cueEndMs;
  delete item.serverId;
  delete item.originalId;
  delete item.serverRevision;
};

/**
 * 限制插件的整批响应，长歌单通过进度事件逐批发送
 * @param value - 待接收的有序曲目列表
 * @param source - 原始请求所属的平台
 * @param ownerId - 本次云盘请求已核实的账号，公共资源不接受私人曲目
 */
const checkTracks = (value: unknown, source: string, ownerId?: string): void => {
  if (!Array.isArray(value) || value.length > 100000) throw new Error("无效的曲目列表");
  for (const row of value) checkTrack(row, source, ownerId);
};

/**
 * 只接收当前能力允许的进度类型
 * @param action - 产生增量消息的能力
 * @param value - 插件返回的增量数据
 * @param source - 所属平台标识
 * @param uploadId - 上传请求的任务标识，其他请求省略
 */
export const checkProgress = (
  action: PlatformCapability,
  value: PlatformProgress,
  source: string,
  uploadId?: string,
): void => {
  if (
    action.module === "cloud" &&
    action.method === "upload" &&
    value.kind === "upload" &&
    value.progress?.uploadId === uploadId &&
    ["checking", "uploading", "finishing"].includes(value.progress.stage) &&
    Number.isFinite(value.progress.loaded) &&
    value.progress.loaded >= 0 &&
    Number.isFinite(value.progress.total) &&
    value.progress.total >= 0
  )
    return;
  if (
    (action.module === "resource" && action.method === "playlist") ||
    (action.module === "library" && action.method === "likedTracks")
  ) {
    if (value.kind === "tracks") return checkTracks(value.tracks, source);
    if (value.kind === "meta" && typeof value.playlist?.name === "string") return;
    if (
      value.kind === "ids" &&
      Array.isArray(value.ids) &&
      value.ids.length <= 100000 &&
      value.ids.every((key) => typeof key === "string" && key.length > 0)
    )
      return;
  }
  throw new Error("平台进度数据无效");
};

/**
 * 歌单引用只能归属当前已确认的账号
 * @param rows - 插件提供的个人歌单列表
 * @param userId - 当前会话的账号标识
 */
const checkPlaylists = (rows: unknown, userId?: string): void => {
  const items = results.libraryItems.parse(rows);
  if (items.some((item) => item.accountRef && item.accountRef.userId !== userId))
    throw new Error("歌单不属于当前账号");
};

/**
 * 校验展示卡片，插件只能返回其平台内的资源
 * @param rows - 发现页或歌手页的资源卡片
 * @param source - 本次请求的平台标识
 */
const checkCovers = (rows: unknown, source: string): void => {
  if (!results.coverItems.safeParse(rows).success) throw new Error("无效的资源卡片");
  for (const row of rows as CoverItem[]) if (row.resource) row.resource.source = source;
};

/**
 * 校验跨进程业务结果，身份由当前路由决定
 * @param action - 本次请求使用的能力
 * @param raw - 插件返回的业务数据
 * @param source - 由宿主认定的平台来源
 * @param userId - 经当前会话确认的账号，用于核对云盘文件归属
 * @returns 可转交给调用方的结果
 */
export const checkResult = (
  action: PlatformCapability,
  raw: unknown,
  source: string,
  userId?: string,
): unknown => {
  const data = raw as Record<string, unknown>;
  switch (action.module) {
    case "search":
      switch (action.method) {
        case "tracks":
        case "playlists":
        case "artists":
        case "albums": {
          if (
            !Array.isArray(data?.items) ||
            data.items.length > 100000 ||
            !results.paging.safeParse(data).success ||
            !results.offset.safeParse(data.nextOffset).success
          )
            throw new Error("搜索分页无效");
          if (action.method === "tracks") checkTracks(data.items, source);
          else
            for (const row of data.items) {
              if (typeof row?.id !== "string" || !row.id || typeof row.name !== "string")
                throw new Error("无效的搜索结果");
              row.source = source;
              delete row.serverId;
              row.kind = action.method.slice(0, -1);
            }
          break;
        }
        default:
          return publicResults.search[action.method].parse(raw);
      }
      break;
    case "resource":
      switch (action.method) {
        case "playlist":
          return undefined;
        case "track":
          if (raw != null) checkTrack(raw, source);
          break;
        case "artist":
          if (raw != null) {
            results.artist.parse(raw);
            checkCovers(data.albums, source);
            data.source = source;
            checkTracks(data.tracks, source);
          }
          break;
        case "album":
          if (raw != null) {
            results.named.parse(data.album);
            checkTracks(data.tracks, source);
          }
          break;
        case "artistSongs":
          if (typeof data?.more !== "boolean") throw new Error("歌手分页无效");
          checkTracks(data.tracks, source);
          break;
      }
      break;
    case "playback":
      if (action.method === "record") return undefined;
      return publicResults.playback[action.method].parse(raw);
    case "cover":
      return publicResults.cover[action.method].parse(raw);
    case "comments":
      if (
        !Array.isArray(data?.list) ||
        data.list.length > 1000 ||
        !results.paging.safeParse(data).success ||
        !data.list.every(
          (row) =>
            typeof row?.id === "string" &&
            row.id &&
            typeof row.text === "string" &&
            typeof row.userName === "string" &&
            (row.reply === undefined || Array.isArray(row.reply)),
        )
      )
        throw new Error("无效的评论页");
      break;
    case "lyrics":
      switch (action.method) {
        case "get":
          if (raw != null) {
            if (typeof data?.content !== "string" || typeof data.format !== "string")
              throw new Error("无效的歌词数据");
            data.platform = source;
          }
          break;
        case "search":
          if (
            !Array.isArray(raw) ||
            !raw.every(
              (row) =>
                typeof row?.name === "string" &&
                typeof row.artist === "string" &&
                typeof row.extra?.id === "string" &&
                !!row.extra.id,
            )
          )
            throw new Error("无效的歌词候选");
          break;
      }
      break;
    case "auth":
      if (action.method === "logout" || action.method === "qrCancel") return undefined;
      return publicResults.auth[action.method].parse(raw);
    case "account":
      return publicResults.account[action.method].parse(raw);
    case "library":
      switch (action.method) {
        case "likedTracks":
        case "like":
        case "delete":
        case "edit":
        case "subscribePlaylist":
        case "subscribeAlbum":
        case "subscribeArtist":
        case "followArtist":
          return undefined;
        case "change":
          results.playlistChange.parse(raw);
          if (data.tracks !== undefined) checkTracks(data.tracks, source);
          break;
        case "create":
          results.named.parse(raw);
          break;
        case "collections":
          checkPlaylists(data?.playlists, userId);
          results.namedItems.parse(data.albums);
          results.count.parse(data.version);
          break;
        case "playlists":
          checkPlaylists(raw, userId);
          break;
        case "artists":
        case "albums":
          results.namedItems.parse(raw);
          break;
        case "likes":
          if (
            !Array.isArray(raw) ||
            raw.length > 100000 ||
            !raw.every((item) => typeof item === "string" && item.length > 0)
          )
            throw new Error("喜欢的歌曲标识无效");
          break;
        default:
          return publicResults.library[action.method].parse(raw);
      }
      break;
    case "cloud":
      switch (action.method) {
        case "delete":
        case "match":
          return undefined;
        case "list":
          results.cloudPage.parse(raw);
          checkTracks(data.tracks, source, userId);
          break;
        default:
          return publicResults.cloud[action.method].parse(raw);
      }
      break;
    case "discover":
      checkCovers(raw, source);
      break;
    case "recommend":
      switch (action.method) {
        case "skip":
          return undefined;
        case "daily":
        case "guest":
        case "radio":
          checkTracks(raw, source);
          break;
        case "heart":
          if (!Array.isArray(raw)) throw new Error("无效的推荐结果");
          for (const row of raw) {
            checkTrack(row?.track, source);
            if (row.context) row.context.provider = source;
          }
          break;
      }
      break;
    case "link":
      return publicResults.link[action.method].parse(raw);
    case "recognition":
      return publicResults.recognition[action.method].parse(raw);
  }
  return raw;
};
