import { z } from "zod/v4";
import { QUALITY_LEVELS, type PlatformModule, type PlatformMethod } from "@splayer/sdk";

const id = z.string().min(1).max(1024);
const cursor = z.string().max(8192).optional();
const offset = z.int().min(0).max(Number.MAX_SAFE_INTEGER);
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
const linkTarget = z.object({ id, type: z.enum(["song", "album", "artist", "playlist", "radio"]) });
const quality = z.enum(QUALITY_LEVELS);
const profile = z.object({
  userId: id,
  nickname: z.string(),
  avatarUrl: z.string(),
  signature: z.string().optional(),
  isVip: z.boolean().optional(),
  vipLevel: z.number().optional(),
});
const url = z.url({ protocol: /^https?$/ });

/** 菜单处理器可以请求的界面操作 */
export const menuResult = z.object({
  toast: z.string().max(4096).optional(),
  openUrl: url.optional(),
  copyText: z
    .string()
    .max(64 * 1024)
    .optional(),
});
const authResult = z.discriminatedUnion("state", [
  z.object({ state: z.literal("authenticated"), profile }),
  z.object({ state: z.enum(["guest", "expired", "unavailable"]) }),
]);

const summary = z.object({
  createdPlaylistCount: offset,
  subPlaylistCount: offset,
  artistCount: offset,
});
const cloudPage = z.object({
  count: offset,
  size: offset,
  maxSize: offset,
  nextOffset: offset.optional(),
});
const uploadResult = z.object({
  success: z.boolean(),
  instant: z.boolean(),
  songId: id.optional(),
  errorCode: z.number().optional(),
});
const coverItems = z
  .array(
    z.object({
      id,
      title: z.string(),
      trackCount: offset,
      resource: z.object({ kind: z.enum(["song", "album", "artist", "playlist"]) }).optional(),
    }),
  )
  .max(100000);
const namedItems = z.array(named).max(100000);
const libraryItems = z.array(accountPlaylist).max(100000);
const suggestions = z
  .array(
    z.object({
      id,
      name: z.string(),
      kind: z.enum(["song", "artist", "album", "playlist"]),
      subtitle: z.string().optional(),
    }),
  )
  .max(1000);

/** 需要保留来源字段的业务结果只检查结构，由接收方绑定平台和账号 */
export const results = {
  named,
  namedItems,
  libraryItems,
  coverItems,
  cloudPage,
  count: offset.optional(),
  paging: z.object({ total: offset, hasMore: z.boolean(), nextCursor: cursor }),
  offset,
  artist: named.extend({
    id,
    trackCount: offset,
    albumCount: offset,
    hasMoreSongs: z.boolean().optional(),
  }),
  playlistChange: z.object({
    changed: offset,
    count: offset.optional(),
    revision: offset.optional(),
  }),
};

/** 仅保留公开字段的返回值，未列入的操作需显式处理来源或批次 */
export const publicResults = {
  auth: {
    status: authResult,
    qrCommit: profile.optional(),
    qrCreate: z.object({ key: id, content: z.string().min(1) }),
    qrCheck: z.object({
      state: z.enum(["expired", "waiting", "scanned", "success"]),
      nickname: z.string().optional(),
      avatarUrl: z.string().optional(),
    }),
    login: z.boolean(),
    web: z.boolean(),
    refresh: z.boolean(),
  },
  account: {
    checkIn: z.enum(["done", "already", "partial", "verify", "failed"]),
  },
  library: {
    counts: summary,
    level: offset.optional(),
  },
  cloud: {
    upload: uploadResult,
  },
  search: {
    suggest: suggestions,
  },
  cover: {
    get: url.nullable(),
    motion: url.nullable(),
  },
  playback: {
    resolve: z.union([
      z.object({ reason: z.enum(["expired", "premium", "unavailable"]) }),
      z.object({
        url,
        isTrial: z.boolean(),
        level: quality.optional(),
        refreshAt: z.number().finite().optional(),
      }),
    ]),
    download: z
      .object({
        url,
        format: z.string().optional(),
        size: z.number().nonnegative().optional(),
        level: quality.optional(),
      })
      .nullable(),
  },
  link: {
    parse: linkTarget.extend({ play: z.boolean().optional() }).nullable(),
    share: url.nullable(),
  },
  recognition: {
    match: z
      .array(
        z.object({
          songId: id,
          title: z.string(),
          artists: z.array(z.string()),
          album: z.string().optional(),
          cover: z.string().optional(),
          startTime: z.number().finite().optional(),
        }),
      )
      .max(100),
  },
} satisfies { [M in PlatformModule]?: Partial<Record<PlatformMethod<M>, z.ZodType>> };
