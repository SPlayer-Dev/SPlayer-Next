/**
 * 可请求的音质档位，从低到高排列
 * - `lq` 标准音质
 * - `sq` 较高音质
 * - `hq` 极高音质
 * - `lossless` 无损音质
 * - `hi-res` 高解析度无损音质
 */
export const QUALITY_LEVELS = ["lq", "sq", "hq", "lossless", "hi-res"] as const;

/** 单个音质档位，取值及顺序见 {@link QUALITY_LEVELS}，实际可用档位取决于音源和账号权限 */
export type QualityLevel = (typeof QUALITY_LEVELS)[number];

/** 平台下载地址及文件信息 */
export interface DownloadSource {
  /** 完整音频的下载地址 */
  url: string;
  /** 来源实际返回的音质档位，可能低于请求值 */
  level?: QualityLevel;
  /** 文件格式，用于确定扩展名 */
  format?: string;
  /** 文件大小（字节） */
  size?: number;
}

/** 向音源请求播放地址时提供的曲目摘要 */
export interface MusicUrlInfo {
  /** 曲目在音源中的原始 ID，独立来源取候选的 `id` */
  songmid: string;
  /** 歌曲名称，可用于核对匹配结果 */
  name?: string;
  /** 歌手名称，内置来源的多位歌手以 `/` 分隔 */
  singer?: string;
  /** 音源扩展信息，例如专辑 ID、文件哈希或搜索候选中保留的字段 */
  [key: string]: unknown;
}

/** 宿主向插件请求指定曲目的播放地址 */
export interface MusicUrlReq {
  /** 目标音源在 `register.sources` 中的标识 */
  source: string;
  /** 宿主请求的音质档位 */
  quality: QualityLevel;
  /** 内置来源提供曲目摘要，独立来源回传搜索候选并补充兼容字段 */
  musicInfo: MusicUrlInfo;
}

/** 插件解析出的音频地址及其有效期 */
export interface MusicUrlRes {
  /** 播放器可直接读取的音频地址 */
  url: string;
  /** 实际返回的音质，降级时填写最终档位 */
  quality?: QualityLevel;
  /** 地址失效时刻的 Unix 毫秒时间戳 */
  expire?: number;
}

/** 独立音源搜索或跨来源匹配时用于查找候选曲目的请求 */
export interface MusicSearchReq {
  /** 目标音源在 `register.sources` 中的标识 */
  source: string;
  /** 用户输入的关键词，或宿主根据歌名和歌手拼接的匹配词 */
  keyword: string;
  /** 从 1 开始的页码，自动匹配时可省略 */
  page?: number;
  /** 请求的候选数量上限，独立来源分页搜索每页最多 50 条 */
  limit?: number;
}

/**
 * 音源返回的候选曲目，宿主可按歌名、歌手、专辑和时长选择匹配项
 * 独立来源会保存候选以便再次取数，每条候选序列化为 JSON 后不得超过 8 KiB
 */
export interface MusicSearchCandidate {
  /** 曲目在该音源内的唯一标识，供后续查询播放地址、歌词和封面 */
  id: string;
  /** 用于展示和匹配的歌曲名称 */
  name: string;
  /** 歌手名称，可包含多位歌手 */
  singer?: string;
  /** 所属专辑名称，用于区分同名曲目的不同版本 */
  album?: string;
  /** 曲目时长，单位为毫秒，用于排除时长差异过大的候选 */
  durationMs?: number;
  /** 搜索结果可直接展示的封面地址 */
  cover?: string;
  /** 后续取数所需的可序列化扩展字段，宿主会随 `musicInfo` 回传 */
  [key: string]: unknown;
}

/** 插件返回的一页候选曲目及分页信息 */
export interface MusicSearchRes {
  /** 本页候选曲目，未找到时返回空数组 */
  list: MusicSearchCandidate[];
  /** 匹配关键词的曲目总数，未知时可省略 */
  total?: number;
  /** 是否还有下一页，省略时宿主按总数或当前页条数推断 */
  hasMore?: boolean;
}

/** 查询指定候选曲目的封面 */
export interface MusicPicReq {
  /** 提供封面的音源标识 */
  source: string;
  /** 独立来源的原始搜索候选，或宿主为其他来源选中的匹配项 */
  musicInfo: MusicSearchCandidate;
}

/** 插件提供的曲目封面 */
export interface MusicPicRes {
  /** 宿主可直接加载的远程图片地址 */
  url: string;
}
