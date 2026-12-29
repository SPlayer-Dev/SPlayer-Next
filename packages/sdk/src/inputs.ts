import { z } from "zod";
import { COMMENT_SORTS } from "./comment.js";
import type {
  PlatformInput,
  PlatformCapability,
  PlatformModule,
  PlatformMethod,
} from "./capabilities.js";
import { QUALITY_LEVELS } from "./source.js";

/**
 * 按需建立公共方法的入参校验表，清单和调用共用同一组方法名
 * @returns 与 PlatformActions 逐项对应的校验器
 */
const createInputs = (): { [M in PlatformModule]: Record<PlatformMethod<M>, z.ZodType> } => {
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
    search: {
      tracks: search,
      artists: search,
      albums: search,
      playlists: search,
      suggest: z.object({ keyword }),
    },
    resource: {
      track: resource,
      artist: resource,
      album: resource,
      playlist: resource,
      artistSongs: resource.extend({ offset }),
    },
    playback: {
      resolve: z.object({
        track,
        level: quality,
        purpose: z.enum(["play", "preload", "download"]),
      }),
      download: z.object({ track, level: quality, usePlayback: z.boolean() }),
      record: z.object({
        track,
        phase: z.enum(["start", "end"]),
        durationMs: z.number().nonnegative(),
        playedMs: z.number().nonnegative(),
        startedAt: z.number().finite(),
      }),
    },
    cover: {
      get: z.object({ track }),
      motion: z.object({ track }),
    },
    comments: {
      list: z.object({
        track,
        sort: z.enum(COMMENT_SORTS),
        page: z.int().positive(),
        limit,
        cursor,
      }),
      replies: z.object({
        track,
        threadId: id.optional(),
        commentId: id,
        limit: limit.optional(),
        cursor,
      }),
    },
    lyrics: {
      get: resource.extend({ track: track.optional() }),
      search: z.object({ keyword }),
    },
    auth: {
      status: empty,
      refresh: empty,
      login: z.object({ value: z.string().trim().min(1).max(65536) }),
      web: empty,
      qrCreate: z.object({ method: id }),
      qrCheck: qr,
      qrCommit: qr,
      qrCancel: qr,
      logout: empty,
    },
    account: {
      checkIn: account.extend({ claimed: z.boolean() }),
    },
    library: {
      collections: account,
      playlists: account,
      likes: account,
      likedTracks: account,
      counts: empty,
      level: empty,
      albums: empty,
      artists: account,
      like: account.extend({ id, like: z.boolean() }),
      subscribePlaylist: subscription,
      subscribeAlbum: subscription,
      subscribeArtist: subscription,
      followArtist: subscription,
      create: account.extend({ name: keyword, privateList: z.boolean() }),
      delete: playlist,
      edit: playlist.extend({
        name: keyword.optional(),
        description: z.string().optional(),
      }),
      change: playlist.extend({
        tracks: z.array(track).min(1),
        cachedTracks: z.array(track).optional(),
        add: z.boolean(),
      }),
    },
    cloud: {
      list: account.extend({ offset }),
      delete: z.object({ ids: z.array(id).min(1) }),
      match: account.extend({ id, matchedId: id }),
      upload: z.object({ path: z.string().min(1).max(32768), uploadId: id }),
    },
    discover: {
      playlists: z.object({ loggedIn: z.boolean() }),
      radar: empty,
      artists: empty,
      albums: empty,
    },
    recommend: {
      daily: empty,
      guest: empty,
      radio: z.object({ mode: z.string().optional(), subMode: z.string().optional() }),
      skip: resource.extend({ playedMs: z.number().nonnegative().optional() }),
      heart: z.object({
        playlistId: id,
        seedId: id,
        seed: track.optional(),
        queueIds: z.array(id).max(100000).optional(),
        liked: z.array(track),
        count: offset,
        fromPlaylist: z.boolean(),
      }),
    },
    link: {
      parse: z.object({ url: z.string().min(1).max(8192) }),
      share: linkTarget.extend({ albumId: id.optional() }),
    },
    recognition: {
      match: z.object({
        fingerprint: z
          .string()
          .min(1)
          .max(128 * 1024),
        durationMs: z.number().positive(),
      }),
    },
  };
};

let inputs: ReturnType<typeof createInputs> | undefined;

/** 清单和请求校验共用同一份方法表 */
export const platformInputs = () => (inputs ??= createInputs());

/**
 * 校验方法和入参，保留原对象中的可选字段
 * @param action - 要调用的方法
 * @param input - 插件入参
 */
export function checkPlatformInput(
  action: PlatformCapability,
  input: unknown,
): asserts input is PlatformInput<PlatformCapability> {
  if (typeof action?.module !== "string" || typeof action.method !== "string")
    throw new Error("平台请求参数无效");
  const modules = platformInputs();
  const methods: Record<string, z.ZodType> = modules[action.module];
  if (
    !Object.hasOwn(modules, action.module) ||
    !Object.hasOwn(methods, action.method) ||
    !methods[action.method].safeParse(input).success
  )
    throw new Error("平台请求参数无效");
}
