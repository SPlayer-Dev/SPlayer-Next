import type { Track } from "./media.js";

/** 云盘上传参数 */
export interface CloudUploadQuery {
  /** 用户选择的本地文件路径 */
  path: string;
  /** 上传任务标识 */
  uploadId: string;
  /** 宿主从所选文件中读取的音频标签 */
  tags?: {
    /** 标题 */
    title?: string;
    /** 歌手 */
    artist?: string;
    /** 专辑 */
    album?: string;
  };
}

/** 云盘列表及容量 */
export interface CloudPage {
  /** 本页转换后的曲目 */
  tracks: Track[];
  /** 云盘总曲目数，来源未提供时为 0 */
  count: number;
  /** 已用容量（字节），来源未提供时为 0 */
  size: number;
  /** 总容量（字节），来源未提供时为 0 */
  maxSize: number;
  /** 下一页在原始列表中的偏移量，包含未转成曲目的条目，缺省表示已读完 */
  nextOffset?: number;
}

/**
 * 单首歌曲上传到云盘的处理阶段
 * - `checking`：读取文件信息并检查云端是否已有相同内容
 * - `uploading`：传输文件内容，秒传时跳过此阶段
 * - `finishing`：将歌曲关联到当前账号的云盘，等待平台确认
 */
export type CloudUploadStage = "checking" | "uploading" | "finishing";

/** 单首上传进度事件 */
export interface CloudUploadProgress {
  /** 发起上传时指定的任务 ID，用于将进度关联到队列中的歌曲 */
  uploadId: string;
  /** 当前处理阶段，进入 `finishing` 后仍需等待最终结果 */
  stage: CloudUploadStage;
  /** 已处理的文件字节数，秒传时可直接达到 `total` */
  loaded: number;
  /** 文件总字节 */
  total: number;
}

/** 单首歌曲上传或秒传结束后返回的结果 */
export interface CloudUploadResult {
  /** 歌曲是否已成功加入云盘 */
  success: boolean;
  /** 是否复用了云端已有文件并完成秒传 */
  instant: boolean;
  /** 成功后平台返回的云盘歌曲 ID */
  songId?: string;
  /** 失败时平台返回的业务错误码，本地错误等无对应码的情况可省略 */
  errorCode?: number;
}
