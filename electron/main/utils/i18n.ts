import type { LocaleCode } from "@shared/types/settings";

interface MainMessages {
  prev: string;
  play: string;
  pause: string;
  next: string;
  addToLiked: string;
  removeFromLiked: string;
  shuffle: string;
  sequential: string;
  repeatList: string;
  repeatOne: string;
  openDesktopLyric: string;
  closeDesktopLyric: string;
  lockDesktopLyric: string;
  unlockDesktopLyric: string;
  openDynamicIsland: string;
  closeDynamicIsland: string;
  openTaskbarLyric: string;
  closeTaskbarLyric: string;
  loginNetease: string;
  quit: string;
}

const messages: Record<LocaleCode, MainMessages> = {
  "zh-CN": {
    prev: "上一曲",
    play: "播放",
    pause: "暂停",
    next: "下一曲",
    addToLiked: "添加到我喜欢",
    removeFromLiked: "从我喜欢中移除",
    shuffle: "随机播放",
    sequential: "顺序播放",
    repeatList: "列表循环",
    repeatOne: "单曲循环",
    openDesktopLyric: "开启桌面歌词",
    closeDesktopLyric: "关闭桌面歌词",
    lockDesktopLyric: "锁定桌面歌词",
    unlockDesktopLyric: "解锁桌面歌词",
    openDynamicIsland: "开启灵动岛",
    closeDynamicIsland: "关闭灵动岛",
    openTaskbarLyric: "开启任务栏歌词",
    closeTaskbarLyric: "关闭任务栏歌词",
    loginNetease: "登录 NCM",
    quit: "退出",
  },
  "en-US": {
    prev: "Previous",
    play: "Play",
    pause: "Pause",
    next: "Next",
    addToLiked: "Add to Liked",
    removeFromLiked: "Remove from Liked",
    shuffle: "Shuffle",
    sequential: "Sequential",
    repeatList: "Repeat All",
    repeatOne: "Repeat One",
    openDesktopLyric: "Open Desktop Lyric",
    closeDesktopLyric: "Close Desktop Lyric",
    lockDesktopLyric: "Lock Desktop Lyric",
    unlockDesktopLyric: "Unlock Desktop Lyric",
    openDynamicIsland: "Open Dynamic Island",
    closeDynamicIsland: "Close Dynamic Island",
    openTaskbarLyric: "Open Taskbar Lyric",
    closeTaskbarLyric: "Close Taskbar Lyric",
    loginNetease: "Log in to NCM",
    quit: "Quit",
  },
};

let currentLocale: LocaleCode = "zh-CN";

/** 获取翻译文本 */
export const t = (key: keyof MainMessages): string => messages[currentLocale][key];

/** 切换语言，返回是否发生变化 */
export const setLocale = (locale: LocaleCode): boolean => {
  if (currentLocale === locale) return false;
  currentLocale = locale;
  return true;
};

/** 获取当前语言 */
export const getLocale = (): LocaleCode => currentLocale;
