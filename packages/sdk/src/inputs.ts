import { z } from "zod";
import { COMMENT_SORTS } from "./comment.js";
import type { PlatformCapability } from "./capabilities.js";
import { QUALITY_LEVELS } from "./source.js";

/**
 * 按需建立公共方法的入参校验表，清单和调用共用同一组方法名
 * @returns 与 PlatformActions 逐项对应的校验器
 */
const createInputs = (): Record<PlatformCapability, z.ZodType> => {
  const id = z.string().min(1).max(1024);
  const cursor = z.string().max(8192).optional();
  const keyword = z.string().trim().min(1).max(256);
  const offset = z.int().min(0).max(Number.MAX_SAFE_INTEGER);
  const limit = z.int().min(1).max(1000);
  const account = z.object({ userId: id });
  const accountRef = account.extend({ id, revision: offset.optional() });
  const named = z.object({ id: id.optional(), name: z.string() });
  const accountPlaylist = named.extend({
    id,
    accountRef: accountRef.optional(),
    subscribed: z.boolean().optional(),
    liked: z.boolean().optional(),
    editable: z.boolean().optional(),
  });
  const resource = z.object({
    id,
    fallbackName: z.string().optional(),
    accountPlaylist: accountPlaylist.optional(),
  });
  const linkTarget = z.object({
    id,
    type: z.enum(["song", "album", "artist", "playlist", "radio"]),
  });
  const search = z.object({ keyword, offset, limit, cursor });
  const qr = z.object({ key: id, method: id });
  const track = z.object({
    id,
    source: id,
    title: z.string(),
    artists: z.array(z.object({ name: z.string() })),
    duration: z.number().finite().nonnegative(),
    ownerId: id.optional(),
  });
  const quality = z.enum(QUALITY_LEVELS);
  const subscription = z.object({
    id,
    userId: id,
    subscriptionId: id.optional(),
    subscribed: z.boolean(),
  });
  const playlist = z.object({ playlist: accountPlaylist });
  const empty = z.union([z.undefined(), z.null()]);

  return {
    "search.tracks": search,
    "search.artists": search,
    "search.albums": search,
    "search.playlists": search,
    "search.suggest": z.object({ keyword }),
    "resource.track": resource,
    "resource.artist": resource,
    "resource.album": resource,
    "resource.playlist": resource,
    "resource.artistSongs": resource.extend({ offset }),
    "playback.resolve": z.object({
      track,
      level: quality,
      purpose: z.enum(["play", "preload", "download"]),
    }),
    "playback.download": z.object({ track, level: quality, usePlayback: z.boolean() }),
    "playback.record": z.object({
      track,
      phase: z.enum(["start", "end"]),
      durationMs: z.number().nonnegative(),
      playedMs: z.number().nonnegative(),
      startedAt: z.number().finite(),
    }),
    "cover.get": z.object({ track }),
    "cover.motion": z.object({ track }),
    "comments.list": z.object({
      track,
      sort: z.enum(COMMENT_SORTS),
      page: z.int().positive(),
      limit,
      cursor,
    }),
    "comments.replies": z.object({
      track,
      threadId: id.optional(),
      commentId: id,
      limit: limit.optional(),
      cursor,
    }),
    "lyrics.get": resource.extend({ track: track.optional() }),
    "lyrics.search": z.object({ keyword }),
    "auth.status": empty,
    "auth.refresh": empty,
    "auth.login": z.object({ value: z.string().trim().min(1).max(65536) }),
    "auth.web": empty,
    "auth.qrCreate": z.object({ method: id }),
    "auth.qrCheck": qr,
    "auth.qrCommit": qr,
    "auth.qrCancel": qr,
    "auth.logout": empty,
    "account.checkIn": account.extend({ claimed: z.boolean() }),
    "library.collections": account,
    "library.playlists": account,
    "library.likes": account,
    "library.likedTracks": account,
    "library.counts": empty,
    "library.level": empty,
    "library.albums": empty,
    "library.artists": account,
    "library.like": account.extend({ id, like: z.boolean() }),
    "library.subscribePlaylist": subscription,
    "library.subscribeAlbum": subscription,
    "library.subscribeArtist": subscription,
    "library.followArtist": subscription,
    "library.create": account.extend({ name: keyword, privateList: z.boolean() }),
    "library.delete": playlist,
    "library.edit": playlist.extend({
      name: keyword.optional(),
      description: z.string().optional(),
    }),
    "library.info": playlist,
    "library.change": playlist.extend({
      tracks: z.array(track).min(1),
      cachedTracks: z.array(track).optional(),
      add: z.boolean(),
    }),
    "cloud.list": account.extend({ offset }),
    "cloud.delete": z.object({ ids: z.array(id).min(1) }),
    "cloud.match": account.extend({ id, matchedId: id }),
    "cloud.upload": z.object({ path: z.string().min(1).max(32768), uploadId: id }),
    "discover.playlists": z.object({ loggedIn: z.boolean() }),
    "discover.radar": empty,
    "discover.artists": empty,
    "discover.albums": empty,
    "recommend.daily": empty,
    "recommend.guest": empty,
    "recommend.radio": z.object({ mode: z.string().optional(), subMode: z.string().optional() }),
    "recommend.skip": resource.extend({ playedMs: z.number().nonnegative().optional() }),
    "recommend.heart": z.object({
      playlistId: id,
      seedId: id,
      seed: track.optional(),
      queueIds: z.array(id).max(100000).optional(),
      liked: z.array(track),
      count: offset,
      fromPlaylist: z.boolean(),
    }),
    "link.parse": z.object({ url: z.string().min(1).max(8192) }),
    "link.share": linkTarget.extend({ albumId: id.optional() }),
    "recognition.match": z.object({
      fingerprint: z
        .string()
        .min(1)
        .max(128 * 1024),
      durationMs: z.number().positive(),
    }),
  };
};

let inputs: ReturnType<typeof createInputs> | undefined;

/**
 * 获取当前 SDK 支持的能力名称，新增方法时由类型检查确保已提供校验器
 * @returns 可用于静态清单的能力名
 */
export const platformCapabilities = (): PlatformCapability[] =>
  Object.keys((inputs ??= createInputs())) as PlatformCapability[];

/**
 * 校验平台业务请求，保留原对象中的可选资源信息
 * @param action - 平台能力名
 * @param input - 待发送给插件的参数
 */
export const checkPlatformInput = (action: PlatformCapability, input: unknown): void => {
  inputs ??= createInputs();
  if (!Object.hasOwn(inputs, action) || !inputs[action].safeParse(input).success)
    throw new Error("平台请求参数无效");
};
