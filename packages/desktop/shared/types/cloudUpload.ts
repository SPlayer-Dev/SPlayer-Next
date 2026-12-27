/** 允许上传的音频扩展名 */
export const AUDIO_EXTENSIONS: string[] = [
  "mp3",
  "flac",
  "wav",
  "m4a",
  "aac",
  "ogg",
  "opus",
  "wma",
  "ape",
  "aiff",
];

/** 选中待上传的本地歌曲 */
export interface PickedSong {
  /** 绝对路径 */
  path: string;
  /** 文件名 */
  name: string;
  /** 字节大小 */
  size: number;
}

/** 主窗口可调用的文件选择接口 */
export interface CloudUploadApi {
  /**
   * 选择允许上传到当前平台账号的本地音频
   * @param platform - 目标平台标识
   * @returns 已选择的音频列表
   */
  pickSongs: (platform: string) => Promise<PickedSong[]>;
}
