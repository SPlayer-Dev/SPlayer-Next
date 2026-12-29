import semver from "semver";
import { z } from "zod";
import { COMMENT_SORTS } from "./comment.js";
import { platformInputs } from "./inputs.js";
import type { PlatformCapabilities } from "./capabilities.js";
import type { PackageManifest } from "./definition.js";
import { PLUGIN_API_VERSION } from "./definition.js";
import { EXTENSION_CAPABILITIES, type ExtensionDescriptor } from "./platform.js";
import { PLUGIN_GRANTS } from "./plugin.js";
import { QUALITY_LEVELS } from "./source.js";
import type { PlatformSetting, PluginSettingItem } from "./settings.js";

/**
 * 检查插件标识，排除原型属性名和系统保留的文件名
 * @param value - 清单声明的插件 ID
 * @returns 是否可作为包与存储标识
 */
export const isPluginId = (value: unknown): value is string =>
  typeof value === "string" &&
  /^[a-z][a-z0-9_-]*(?:\.[a-z0-9_-]+)*$/.test(value) &&
  value.length <= 100 &&
  !Object.hasOwn(Object.prototype, value) &&
  !/^(?:con|prn|aux|nul|com\d|lpt\d)(?:\.|$)/i.test(value);

/**
 * 区分在线资源标识与播放器内建的资源类型
 * @param value - 歌曲来源或平台声明
 * @returns 标识是否合法，不代表已安装
 */
export const isPlatformId = (value: unknown): value is string =>
  isPluginId(value) &&
  !["local", "streaming", "plugin", "auto", "self", "ttml", "am", "external", "embedded"].includes(
    value,
  );

/**
 * 校验覆盖值，默认值和用户修改使用相同的边界
 * @param field - 声明的控件
 * @param value - 候选设置值
 * @returns 值是否适用于此控件
 */
export const acceptsSetting = (
  field: PlatformSetting | PluginSettingItem,
  value: unknown,
): boolean => {
  switch (field.type) {
    case "switch":
      return typeof value === "boolean";
    case "number":
      return (
        typeof value === "number" &&
        Number.isFinite(value) &&
        value >= (field.min ?? -Infinity) &&
        value <= (field.max ?? Infinity)
      );
    case "select":
      return !!field.options?.some((item) => item.value === value);
    case "text":
      return typeof value === "string" && value.length <= 8192;
  }
};

/**
 * 检查表单字段和平台配置键，避免与对象原型冲突
 * @param key - 清单中的字段名
 * @returns 是否为有效的局部键
 */
const isKey = (key: string): boolean =>
  /^[a-zA-Z0-9_-][a-zA-Z0-9_.-]{0,99}$/.test(key) && !Object.hasOwn(Object.prototype, key);

/**
 * 清单只在构建、安装或激活时校验，播放调用不构造校验器
 * @returns 当前格式支持的静态描述
 */
const createSchema = () => {
  const label = z.string().trim().min(1).max(160);
  const key = z.string().refine(isKey);
  const info = z.string().max(8192);
  const link = z.url({ protocol: /^https?$/ });
  const options = z.strictObject({ label, value: key });
  const field = { key, label, description: info.optional() };
  const fields = {
    ...field,
    parent: key.optional(),
    beta: z.boolean().optional(),
    confirm: z.strictObject({ title: label, content: info }).optional(),
    sessionScoped: z.boolean().optional(),
  };
  const platformSetting = z.discriminatedUnion("type", [
    z.strictObject({ ...fields, type: z.literal("switch"), default: z.boolean() }),
    z.strictObject({
      ...fields,
      type: z.literal("select"),
      default: key,
      options: z.array(options).min(1).max(128),
    }),
  ]);
  const setting = z.strictObject({
    ...field,
    type: z.enum(["switch", "select", "number", "text"]),
    default: z.union([z.string(), z.boolean(), z.number()]),
    min: z.number().optional(),
    max: z.number().optional(),
    placeholder: info.optional(),
    options: z.array(options).max(128).optional(),
  });
  const qualities = z.array(z.enum(QUALITY_LEVELS)).min(1).max(QUALITY_LEVELS.length).optional();
  const methods = platformInputs();
  const capabilities: z.ZodType<PlatformCapabilities> = z.strictObject(
    Object.fromEntries(
      Object.entries(methods).map(([group, validators]) => [
        group,
        z
          .array(z.enum(Object.keys(validators)))
          .min(1)
          .max(Object.keys(validators).length)
          .optional(),
      ]),
    ),
  );
  const extensions: z.ZodType<ExtensionDescriptor["capabilities"]> = z.strictObject(
    Object.fromEntries(
      Object.entries(EXTENSION_CAPABILITIES).map(([group, names]) => [
        group,
        z.array(z.enum(names)).min(1).max(names.length).optional(),
      ]),
    ),
  );
  const platform = z.strictObject({
    id: z.string().refine(isPlatformId),
    name: label,
    capabilities,
    settings: z.array(platformSetting).max(128).optional(),
    auth: z
      .strictObject({
        userIdLabel: label,
        cookieHint: info.optional(),
        qrMethods: z.array(z.strictObject({ key, label })).min(1).max(16).optional(),
      })
      .optional(),
    playback: z.strictObject({ qualities, recordSetting: key.optional() }).optional(),
    comments: z
      .strictObject({ sorts: z.array(z.enum(COMMENT_SORTS)).min(1).max(COMMENT_SORTS.length) })
      .optional(),
    lyrics: z
      .strictObject({
        formats: z
          .array(z.enum(["ttml", "lys", "qrc", "krc", "yrc", "lrc", "ass", "srt"]))
          .min(1)
          .max(8),
        ttmlPrefix: key.optional(),
      })
      .optional(),
    link: z
      .strictObject({
        hosts: z
          .array(
            z
              .string()
              .max(253)
              .regex(/^[a-z0-9-]+(?:\.[a-z0-9-]+)+$/),
          )
          .max(64)
          .optional(),
        protocols: z
          .array(
            z
              .string()
              .regex(/^[a-z][a-z0-9+.-]{1,40}$/)
              .refine(
                (v) =>
                  !["http", "https", "file", "javascript", "data", "cache", "splayer"].includes(v),
              ),
          )
          .max(16)
          .optional(),
      })
      .optional(),
    recommend: z
      .strictObject({
        radioModes: z
          .array(
            options.extend({
              description: info.optional(),
              scenes: z
                .array(options.extend({ group: label.optional() }))
                .max(256)
                .optional(),
            }),
          )
          .max(32)
          .optional(),
        dailyHour: z.int().min(0).max(23).optional(),
      })
      .optional(),
    utcOffset: z.int().min(-720).max(840).optional(),
    account: z
      .strictObject({
        autoCheckInSetting: key.optional(),
        checkInWhen: z.record(key, z.union([z.string(), z.boolean()])).optional(),
      })
      .optional(),
  });
  const extension = z.strictObject({
    target: z.string().refine(isPlatformId),
    capabilities: extensions,
    playback: z.strictObject({ qualities }).optional(),
    lyrics: z.strictObject({ formats: platform.shape.lyrics.unwrap().shape.formats }).optional(),
  });
  return z.strictObject({
    id: z.string().refine(isPluginId),
    name: label,
    version: label.refine((v) => !!semver.valid(v)),
    apiVersion: z.literal(PLUGIN_API_VERSION, {
      error: `插件接口版本不兼容，当前支持版本 ${PLUGIN_API_VERSION}`,
    }),
    entry: z
      .string()
      .max(128)
      .regex(/^[a-zA-Z0-9_-][\w.-]*\.mjs$/),
    author: label.optional(),
    description: info.optional(),
    homepage: link.optional(),
    updateUrl: link.optional(),
    changelog: info.optional(),
    grant: z.array(z.enum(PLUGIN_GRANTS)).max(PLUGIN_GRANTS.length).default([]),
    events: z
      .array(z.enum(["trackChange", "lyricChange", "lineChange", "playStateChange"]))
      .max(4)
      .optional(),
    settings: z.array(setting).max(128).optional(),
    menus: z
      .array(z.strictObject({ id: key, label, sources: z.array(key).max(128).optional() }))
      .max(64)
      .optional(),
    platforms: z
      .array(z.union([platform, extension]))
      .max(32)
      .default([]),
  });
};

let schema: ReturnType<typeof createSchema> | undefined;

/**
 * 校验同一作用域内的标识互不重复
 * @param keys - 同一作用域中的全部标识
 */
const unique = (keys: readonly string[] = []): void => {
  if (new Set(keys).size !== keys.length) throw new Error("插件清单存在重复标识");
};

/**
 * 校验默认值与控件以及依赖关系的一致性
 * @param fields - 按展示顺序声明的设置列表
 */
const validateSettings = (fields: readonly (PlatformSetting | PluginSettingItem)[] = []): void => {
  unique(fields.map((item) => item.key));
  const switches = new Set<string>();
  for (const field of fields) {
    if (!acceptsSetting(field, field.default)) throw new Error(`设置默认值不合法 ${field.key}`);
    if (field.type === "select") unique(field.options?.map((item) => item.value));
    if ("parent" in field && field.parent) {
      if (!switches.has(field.parent)) throw new Error(`设置依赖无效 ${field.key}`);
    } else if (field.type === "switch") switches.add(field.key);
  }
};

/**
 * 解析包清单并拒绝无法安全分发的声明
 * @param raw - 从 JSON 读取或从插件导出提取的数据
 * @returns 已检查可用性和默认值的静态清单
 */
export const parsePluginManifest = (raw: unknown): PackageManifest => {
  schema ??= createSchema();
  const result = schema.safeParse(raw);
  if (!result.success) {
    const issue = result.error.issues[0];
    throw new Error(`无效的插件清单 ${issue.path.join(".")} ${issue.message}`);
  }
  const manifest = result.data;
  unique(manifest.platforms.map((p) => ("target" in p ? p.target : p.id)));
  unique(manifest.grant);
  unique(manifest.events);
  unique(manifest.menus?.map((menu) => menu.id));
  validateSettings(manifest.settings);
  if (manifest.menus?.length && !manifest.grant.includes("ui"))
    throw new Error("菜单需要声明 ui 权限");
  for (const p of manifest.platforms) {
    const entries = Object.values(p.capabilities);
    if (!entries.some((methods) => methods?.length)) throw new Error("平台未提供任何方法");
    for (const methods of entries) unique(methods);
    unique(p.playback?.qualities);
    unique(p.lyrics?.formats);
    const caps: PlatformCapabilities = p.capabilities;
    if (
      !!caps.lyrics?.includes("get") !== !!p.lyrics?.formats ||
      (caps.lyrics?.includes("search") && !caps.lyrics?.includes("get"))
    )
      throw new Error("歌词格式和处理器不匹配");
    if ("target" in p) continue;
    validateSettings(p.settings);
    unique(p.comments?.sorts);
    unique(p.recommend?.radioModes?.map((mode) => mode.value));
    for (const mode of p.recommend?.radioModes ?? [])
      unique(mode.scenes?.map((scene) => scene.value));
    unique(p.link?.hosts);
    unique(p.link?.protocols);
    unique(p.auth?.qrMethods?.map((method) => method.key));
    if (
      !!caps.comments?.includes("list") !== !!p.comments?.sorts ||
      (caps.comments?.includes("replies") && !caps.comments?.includes("list"))
    )
      throw new Error("评论排序和处理器不匹配");
    if (!!caps.link?.includes("parse") !== !!(p.link?.hosts?.length || p.link?.protocols?.length))
      throw new Error("链接范围和处理器不匹配");
    if (
      p.playback?.recordSetting &&
      (!caps.playback?.includes("record") ||
        !p.settings?.some(
          (field) => field.key === p.playback?.recordSetting && field.type === "switch",
        ))
    )
      throw new Error("播放记录缺少开关或处理器");
    if (p.recommend?.radioModes?.length && !caps.recommend?.includes("radio"))
      throw new Error("电台模式缺少对应处理器");
    if (caps.resource?.includes("artistSongs") && !caps.resource?.includes("artist"))
      throw new Error("歌手分页需要歌手详情");
    if (
      caps.cloud?.includes("delete") ||
      caps.cloud?.includes("match") ||
      caps.cloud?.includes("upload")
    ) {
      if (!caps.cloud?.includes("list")) throw new Error("云盘操作需要云盘列表");
    }
    if (
      caps.library?.includes("collections") &&
      (caps.library?.includes("playlists") || caps.library?.includes("albums"))
    )
      throw new Error("合并收藏接口不能同时声明独立歌单或专辑接口");
    if (caps.library?.includes("followArtist") && caps.library?.includes("subscribeArtist"))
      throw new Error("同一份歌手列表不能同时表示关注与收藏");
    if (
      (caps.library?.includes("followArtist") || caps.library?.includes("subscribeArtist")) &&
      !caps.library?.includes("artists")
    )
      throw new Error("修改歌手关系需要歌手列表");
    if (
      caps.library?.includes("subscribeAlbum") &&
      !caps.library?.includes("collections") &&
      !caps.library?.includes("albums")
    )
      throw new Error("修改专辑收藏需要专辑列表");
    if (
      caps.library?.includes("subscribePlaylist") &&
      !caps.library?.includes("collections") &&
      !caps.library?.includes("playlists")
    )
      throw new Error("修改歌单收藏需要歌单列表");
    if (caps.library?.includes("like") && !caps.library?.includes("likes"))
      throw new Error("红心写入需要喜欢标识列表");
    if (p.auth?.qrMethods && !caps.auth?.includes("qrCreate"))
      throw new Error("扫码方式缺少对应处理器");
    if (caps.auth?.includes("web") && !manifest.grant.includes("web"))
      throw new Error("网页登录需要 web 权限");
    const needsAccount = p.auth || caps.auth || caps.account || caps.library || caps.cloud;
    if (needsAccount && (!caps.auth?.includes("status") || !p.auth))
      throw new Error("缺少账号资料声明或状态查询");
    if (
      caps.auth?.some((k) => k.startsWith("qr")) &&
      !(
        caps.auth?.includes("qrCreate") &&
        caps.auth?.includes("qrCheck") &&
        caps.auth?.includes("qrCommit")
      )
    )
      throw new Error("扫码登录缺少处理器");
    if (p.account && !caps.account?.includes("checkIn")) throw new Error("签到选项缺少对应处理器");
    for (const [key, value] of Object.entries(p.account?.checkInWhen ?? {})) {
      const field = p.settings?.find((item) => item.key === key);
      if (!field || !acceptsSetting(field, value))
        throw new Error("签到条件必须引用有效的平台设置");
    }
    if (
      p.account?.autoCheckInSetting &&
      !p.settings?.some(
        (field) => field.key === p.account?.autoCheckInSetting && field.type === "switch",
      )
    )
      throw new Error("自动签到开关未声明");
  }
  return manifest;
};
