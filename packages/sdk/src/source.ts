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
