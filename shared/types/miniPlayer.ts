import type { PluginQuality } from "./plugin";
import type { LyricDisplayOptions } from "./lyrics";
import type { LocaleCode } from "./settings";

export const miniViews = ["compact", "artwork", "lyrics", "queue"] as const;
export type MiniView = (typeof miniViews)[number];

export interface MiniLayout {
  view: MiniView;
  width: number;
  pinned: boolean;
}

export interface MiniWindowState extends MiniLayout {
  x: number | null;
  y: number | null;
}

/** 仅同步独立播放快照中没有的界面状态 */
export interface MiniControls extends LyricDisplayOptions {
  locale: LocaleCode;
  color: string | null;
  trackKey: string;
  duration: number;
  volume: number;
  liked: boolean;
  canLike: boolean;
  shuffle: boolean;
  repeatOne: boolean;
  fm: boolean;
  heart: boolean;
  canDownload: boolean;
}

export const MINI_PAGE_SIZE = 40;

export interface MiniQueue {
  start: number;
  total: number;
  current: number;
  items: { key: string; title: string; artist: string; cover?: string }[];
}

export type MiniAction =
  | { type: "toggle" | "prev" | "next" | "shuffle" | "repeat" }
  | { type: "volume"; value: number }
  | { type: "seek"; key: string; value: number }
  | { type: "like"; key: string }
  | { type: "download"; key: string; quality?: PluginQuality }
  | { type: "play"; key: string; index: number }
  | { type: "page"; start: number | null };

/** 只在小窗存在时订阅主界面的状态 */
export interface MiniPlayerApi {
  open: () => void;
  close: () => void;
  toggleMain: () => void;
  layout: (patch?: Partial<MiniLayout>) => Promise<MiniLayout>;
  command: (action: MiniAction) => void;
  onControls: (callback: (data: MiniControls) => void) => () => void;
  onQueue: (callback: (data: MiniQueue) => void) => () => void;
  onConnected: (callback: (open: boolean) => void) => () => void;
  onCommand: (callback: (action: MiniAction) => void) => () => void;
  sendControls: (data: MiniControls) => void;
  sendQueue: (data: MiniQueue) => void;
  connect: () => void;
}
