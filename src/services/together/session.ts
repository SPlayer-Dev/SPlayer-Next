/**
 * NCM 双人一起听（Listen Together）核心状态机
 *
 * 状态流转与 HTTP 轮询同步协议参考 CirrusMusic (MIT) 的 TogetherSession，
 * 并内置针对服务端归一化/截断/旋转歌单时「保播不回滚」、过期指令过滤
 * 以及多音源 / NCM 云盘曲目过滤与同步对齐
 */

import type { PlayerState, RepeatMode, ShuffleMode, Track } from "@shared/types/player";
import {
  TOGETHER_PROGRESS_MAX,
  TOGETHER_ROOM_ENDED_CODE,
  TOGETHER_SONGS_MAX,
  buildTogetherShareLink,
  isTogetherEligibleTrack,
  isValidTogetherRoomId,
  isValidTogetherSongId,
  isValidTogetherUserId,
  summarizeTogetherTracks,
  type TogetherEndReason,
  type TogetherIneligibleReason,
  type TogetherInvite,
  type TogetherList,
  type TogetherMember,
  type TogetherPlayAction,
  type TogetherPlayMode,
  type TogetherPlaylist,
  type TogetherQueueSummary,
  type TogetherReportedPlay,
  type TogetherSavedRoom,
  type TogetherState,
  type TogetherTrigger,
  type TogetherVersion,
} from "@shared/types/together";
import type {
  TogetherApi,
  TogetherCallResult,
  TogetherInviteRefer,
  TogetherPlayPayload,
} from "@/apis/together/netease";

/** 播放器实时快照（毫秒精度） */
export interface TogetherLocalSnapshot {
  /** 当前播放的可同步 NCM 歌曲 ID；非 NCM、云盘或无曲目为空字符串 */
  songId: string;
  /** 当前播放曲目不可同步的原因（存在当前曲目且不可同步时填充） */
  ineligibleReason?: TogetherIneligibleReason | null;
  /** 当前播放器状态 */
  state: PlayerState;
  /** 当前是否处于加载中 */
  loading: boolean;
  /** 播放意图：true 表示播放中或期望播放 */
  playing: boolean;
  /** 当前播放进度（毫秒） */
  positionMs: number;
  /** 当前曲目总时长（毫秒） */
  durationMs: number;
  /** seek 单调递增版本号 */
  seekRevision: number;
  /** 当前是否为自然曲尾自动切歌 */
  autoEnded: boolean;
}

/** 本地队列快照 */
export interface TogetherLocalQueueSnapshot {
  /** 私人 FM 播放时普通队列不代表当前曲目 */
  fmMode?: boolean;
  /** 队列中的所有曲目 */
  tracks: readonly Track[];
  /** 未洗牌前的原始曲目顺序（随机模式开启时非空） */
  originalTracks: readonly Track[] | null;
  /** 当前队列下标 */
  playIndex: number;
  repeatMode: RepeatMode;
  shuffleMode: ShuffleMode;
}

/** 适配器接口：解耦具体 Pinia/播放器实现，方便离线单测 */
export interface TogetherPlayerAdapter {
  getAccountId: () => string | null;
  getPlaybackSnapshot: () => TogetherLocalSnapshot;
  getQueueSnapshot: () => TogetherLocalQueueSnapshot;
  resolveTracksByIds: (ids: string[]) => Promise<Track[]>;
  applyQueue: (
    items: readonly Track[],
    startIndex: number,
    repeatMode: RepeatMode,
    keepActiveIfSame: boolean,
    autoPlay: boolean,
    /** 随机模式下，原序中各项在实际播放队列中的下标 */
    originalOrder?: readonly number[],
  ) => Promise<{ ok: boolean; keptActive: boolean }>;
  applyTrack: (index: number, autoPlay: boolean, startPositionMs?: number) => Promise<boolean>;
  play: () => Promise<void>;
  pause: () => Promise<void>;
  seek: (positionMs: number) => Promise<boolean>;
}

/** 轮询与防抖时间参数（毫秒） */
export interface TogetherTiming {
  pollMs: number;
  statusMs: number;
  heartbeatMs: number;
  lostMs: number;
  settleMs: number;
  reportMs: number;
  replaceMs: number;
  leaveMs: number;
  correctMs: number;
}

export const DEFAULT_TOGETHER_TIMING: TogetherTiming = {
  pollMs: 2000,
  statusMs: 10_000,
  heartbeatMs: 20_000,
  lostMs: 60_000,
  settleMs: 5000,
  reportMs: 200,
  replaceMs: 300,
  leaveMs: 3000,
  correctMs: 1500,
};

/** 对外暴露的只读状态视图 */
export interface TogetherViewState {
  state: TogetherState;
  connected: boolean;
  roomId: string;
  creatorId: string;
  members: TogetherMember[];
  joining: boolean;
  resuming: boolean;
  hint: string;
  lastReason: TogetherEndReason | null;
  shareLink: string;
  savedRoom: TogetherSavedRoom | null;
}

export interface TogetherControllerHooks {
  confirmRoomSwitch?: () => Promise<boolean>;
  onStateChange?: (view: TogetherViewState) => void;
  onEnded?: (reason: TogetherEndReason, hint: string) => void;
  onSavedRoomChange?: (saved: TogetherSavedRoom | null) => void;
  onSkippedTracks?: (summary: TogetherQueueSummary) => void;
  onIneligibleTrack?: (reason: TogetherIneligibleReason) => void;
}

interface PendingReplace {
  revision: number;
  version: number;
}

interface ExpectState {
  songId: string;
  playing: boolean;
  until: number;
  seeking: boolean;
}

interface PendingSeek {
  songId: string;
  positionMs: number;
  at: number;
  playing: boolean;
}

const SONG_DETAIL_CHUNK_SIZE = 200;
const TRACK_CACHE_LIMIT = 2000;
const PLAY_RETRY_LIMIT = 2;
/** 版本 0 为未发送过队列，本账号第一次提交从 1 开始 */
const FIRST_LIST_VERSION = 1;
const RECENT_PLAY_LIMIT = 32;

const clampProgress = (ms: number): number =>
  Math.max(0, Math.min(TOGETHER_PROGRESS_MAX, Math.round(Number.isFinite(ms) ? ms : 0)));

const arraysEqual = (a: readonly string[], b: readonly string[]): boolean => {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return false;
  }
  return true;
};

const membersEqual = (a: readonly TogetherMember[], b: readonly TogetherMember[]): boolean => {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (
      a[i].userId !== b[i].userId ||
      a[i].nickname !== b[i].nickname ||
      a[i].avatarUrl !== b[i].avatarUrl
    ) {
      return false;
    }
  }
  return true;
};

const effectiveOrder = (
  display: readonly string[],
  random: readonly string[],
  mode: TogetherPlayMode,
): string[] => (mode === "RANDOM" && random.length > 0 ? [...random] : [...display]);

/** 按展示顺序排列当前播放窗口的下标，重复曲目逐次匹配，未备份的新歌追加到末尾 */
const displayIndices = (order: readonly string[], display: readonly string[]): number[] => {
  const positions = new Map<string, number[]>();
  for (let i = order.length - 1; i >= 0; i--) {
    const id = order[i];
    const indices = positions.get(id);
    if (indices) indices.push(i);
    else positions.set(id, [i]);
  }
  const result: number[] = [];
  for (const id of display) {
    const index = positions.get(id)?.pop();
    if (index !== undefined) result.push(index);
    if (result.length === order.length) return result;
  }
  const used = new Set(result);
  for (let i = 0; i < order.length; i++) {
    if (!used.has(i)) result.push(i);
  }
  return result;
};

const placeholderTrack = (id: string): Track => ({
  id,
  source: "netease",
  title: `Track ${id}`,
  artists: [],
  duration: 0,
});

const windowAroundActive = (ids: readonly string[], activeIdx: number): string[] => {
  if (ids.length <= TOGETHER_SONGS_MAX) return [...ids];
  if (activeIdx < 0 || activeIdx < TOGETHER_SONGS_MAX) {
    return ids.slice(0, TOGETHER_SONGS_MAX);
  }
  const start = Math.max(0, Math.min(activeIdx - 200, ids.length - TOGETHER_SONGS_MAX));
  return ids.slice(start, start + TOGETHER_SONGS_MAX);
};

export class TogetherSessionController {
  private readonly api: TogetherApi;
  private readonly player: TogetherPlayerAdapter;
  private readonly timing: TogetherTiming;
  private readonly clock: () => number;
  private readonly hooks: TogetherControllerHooks;

  private state: TogetherState = "idle";
  private joining = false;
  private resuming = false;
  private generation = 0;
  /** 本地编辑立即让在途的旧轮询和曲目解析失效 */
  private queueRevision = 0;
  /** 上次提交结果未知时，先读取服务端队列再决定是否继续上报 */
  private unconfirmedReplace: PendingReplace | null = null;
  private me = "";
  private creatorId = "";
  private inviterId = "";
  private roomId = "";
  private members: TogetherMember[] = [];
  private connected = true;
  private lastOk = 0;
  private hint = "";
  private lastReason: TogetherEndReason | null = null;

  private display: string[] = [];
  private random: string[] = [];
  private mode: TogetherPlayMode = "ORDER_LOOP";
  private versions: TogetherVersion[] = [];
  private serverSeq = -1;
  private clientSeq = 0;
  /** 轮询可能跨过多个本地操作，保留本房间最近发出的指令以识别延迟回显 */
  private readonly recentPlays: TogetherPlayPayload[] = [];
  private serverClockOffset: number | null = null;

  private polling = false;
  private statusing = false;
  private beating = false;
  private replacing: PendingReplace | null = null;
  /** 远端新列表尚未写入播放器时，只暂缓同一版旧队列上的播放上报 */
  private rebuildingRevision: number | null = null;
  private rebuilding = false;

  private expect: ExpectState | null = null;
  private pendingSeek: PendingSeek | null = null;
  private local: TogetherLocalSnapshot;
  private pendingOut: Omit<TogetherPlayPayload, "clientSeq"> | null = null;
  private sendingPlay = false;
  /** 写入结果未知时，等下一次有效轮询确认后再决定是否补发 */
  private unconfirmedPlay: { command: TogetherPlayPayload; retriesLeft: number } | null = null;

  private pollTimer: ReturnType<typeof setInterval> | null = null;
  private statusTimer: ReturnType<typeof setInterval> | null = null;
  private beatTimer: ReturnType<typeof setInterval> | null = null;
  private reportTimer: ReturnType<typeof setTimeout> | null = null;
  private replaceTimer: ReturnType<typeof setTimeout> | null = null;
  private cancelLeave: (() => void) | null = null;
  private resumeTimer: ReturnType<typeof setTimeout> | null = null;

  /** 有界曲目元数据缓存，避免大歌单轮询重复拉 song/detail */
  private readonly trackCache = new Map<string, Track>();

  /**
   * 服务端房间歌单中已接收的公开 NCM 歌曲 ID 集合
   * 仅用于兼容「对方放入公开曲库歌曲、本端账号恰好存在同 ID 已匹配云盘副本」的场景，
   * 避免本端 `song/detail` 返回 `pc/cs` 标记后触发无限重排循环
   */
  private readonly remoteAcceptedIds = new Set<string>();

  constructor(options: {
    api: TogetherApi;
    player: TogetherPlayerAdapter;
    timing?: Partial<TogetherTiming>;
    clock?: () => number;
    hooks?: TogetherControllerHooks;
  }) {
    this.api = options.api;
    this.player = options.player;
    this.timing = { ...DEFAULT_TOGETHER_TIMING, ...options.timing };
    this.clock = options.clock ?? (() => Date.now());
    this.hooks = options.hooks ?? {};
    this.local = this.player.getPlaybackSnapshot();
  }

  /** 判断曲目在当前会话中是否允许同步 */
  public isTrackAllowedInSession(track: Track | null | undefined): boolean {
    if (!track) return false;
    if (isTogetherEligibleTrack(track)) return true;
    return (
      (this.state === "active" || this.state === "starting") &&
      track.source === "netease" &&
      track.cloud === true &&
      isValidTogetherSongId(track.id) &&
      this.remoteAcceptedIds.has(track.id)
    );
  }

  /** 当前只读状态快照 */
  public getView(): TogetherViewState {
    const shareLink =
      this.state === "active" && this.roomId && this.me
        ? buildTogetherShareLink(
            this.roomId,
            this.me,
            this.roomOrder().includes(this.local.songId) ? this.local.songId : undefined,
          )
        : "";
    return {
      state: this.state,
      connected: this.connected,
      roomId: this.roomId,
      creatorId: this.creatorId,
      members: [...this.members],
      joining: this.joining,
      resuming: this.resuming,
      hint: this.hint,
      lastReason: this.lastReason,
      shareLink,
      savedRoom: this.getSavedRoom(),
    };
  }

  /** 是否可以创建房间（需已登录且队列含至少一首非云盘 NCM 歌曲） */
  public canCreate(): boolean {
    if (this.state !== "idle" || this.player.getQueueSnapshot().fmMode) return false;
    const uid = this.player.getAccountId();
    if (!uid || !isValidTogetherUserId(uid)) return false;
    return this.localOrder().length > 0;
  }

  /** 返回重启后可恢复的房间信息 */
  public getSavedRoom(): TogetherSavedRoom | null {
    if (this.state !== "active" || !this.roomId || !this.me) return null;
    return { roomId: this.roomId, accountId: this.me, joining: this.joining };
  }

  /** 创建新房间，以本地合法 NCM 队列初始化房间歌单 */
  public async create(): Promise<boolean> {
    if (!this.canCreate()) return false;
    const gen = this.begin();
    this.emitChange();

    const status = await this.api.getStatus();
    if (!this.isCurrent(gen, "starting")) return false;
    if (status.outcome !== "acknowledged") {
      this.hint = status.hint ?? "";
      this.end(status.outcome === "rejected" ? "rejected" : "failed", false, true);
      return false;
    }
    if (status.inRoom && status.room) {
      const confirmed = await this.hooks.confirmRoomSwitch?.();
      if (!this.isCurrent(gen, "starting")) return false;
      if (!confirmed) {
        this.end("left", false, true);
        return false;
      }
      const left = await this.api.endRoom(status.room.id);
      if (!this.isCurrent(gen, "starting")) return false;
      if (left.outcome !== "acknowledged" && !this.isRoomOver(left)) {
        this.end("failed", false, true);
        return false;
      }
    }

    const created = await this.api.createRoom();
    if (!this.isCurrent(gen, "starting")) return false;
    if (created.outcome !== "acknowledged" || !created.room) {
      this.hint = created.hint ?? "";
      this.end(created.outcome === "rejected" ? "rejected" : "failed", false);
      return false;
    }

    this.roomId = created.room.id;
    this.creatorId = created.room.creatorId ?? this.me;
    this.members = created.room.members;

    const rawQueue = this.player.getQueueSnapshot();
    const summary = summarizeTogetherTracks(rawQueue.tracks);
    const rawActive = rawQueue.tracks[rawQueue.playIndex];
    const activeWasIneligible =
      (rawActive !== undefined && !isTogetherEligibleTrack(rawActive)) ||
      (this.local.ineligibleReason != null && this.local.ineligibleReason !== "invalid_id");

    const list = this.localList();
    if (list.display.length === 0) {
      this.end("empty_room", true);
      return false;
    }
    this.display = [...list.display];
    this.random = [...list.random];
    this.mode = list.mode;
    this.versions = [{ userId: this.me, version: FIRST_LIST_VERSION }];

    const replaced = await this.api.reportReplaceQueue({
      roomId: this.roomId,
      list,
      versions: this.versions,
      clientSeq: this.clientSeq++,
    });
    if (!(await this.confirmInitialWrite(replaced, gen)) || !this.isCurrent(gen, "starting"))
      return false;

    // 队列含云盘或非 NCM 曲目时，同步剔除本地队列中的不支持项，避免本地播着云盘/异源与房间脱节
    if (summary.ineligibleCount > 0 || activeWasIneligible) {
      const order = effectiveOrder(list.display, list.random, list.mode).slice(
        0,
        TOGETHER_SONGS_MAX,
      );
      const tracks = await this.resolveTracks(order);
      if (!this.isCurrent(gen, "starting")) return false;

      this.local = this.player.getPlaybackSnapshot();
      const anchor = list.anchor || order[0];
      const startIdx = Math.max(0, order.indexOf(anchor));
      const keepActive =
        isValidTogetherSongId(this.local.songId) && order[startIdx] === this.local.songId;
      const on = this.local.playing;
      const repeatMode: RepeatMode = list.mode === "SINGLE_LOOP" ? "one" : "list";

      if (!keepActive) {
        this.expect = {
          songId: order[startIdx],
          playing: on,
          until: this.clock() + this.timing.settleMs,
          seeking: false,
        };
      }

      this.rebuilding = true;
      try {
        const originalOrder =
          list.mode === "RANDOM" ? displayIndices(order, list.display) : undefined;
        await this.player.applyQueue(tracks, startIdx, repeatMode, keepActive, on, originalOrder);
      } finally {
        if (gen === this.generation) this.rebuilding = false;
      }
      if (!this.isCurrent(gen, "starting")) return false;
      if (summary.ineligibleCount > 0) {
        this.hooks.onSkippedTracks?.(summary);
      }
    }

    this.local = this.player.getPlaybackSnapshot();
    const anchor = list.anchor || list.display[0];
    const progressMs = this.local.songId === anchor ? clampProgress(this.local.positionMs) : 0;
    const on = this.local.playing;
    const initial: TogetherPlayPayload = {
      roomId: this.roomId,
      action: on ? "PLAY" : "PAUSE",
      former: anchor,
      target: anchor,
      status: on ? "PLAY" : "PAUSE",
      progressMs,
      clientSeq: this.clientSeq++,
      trigger: "MANUAL",
    };
    const result = await this.reportPlay(initial);
    if (!(await this.confirmInitialWrite(result, gen, initial)) || !this.isCurrent(gen, "starting"))
      return false;
    this.activate(gen);
    return true;
  }

  /** 建房队列和首条播放指令都必须确认，回包丢失时只读核实并保留可恢复房间 */
  private async confirmInitialWrite(
    result: TogetherCallResult,
    gen: number,
    command?: TogetherPlayPayload,
  ): Promise<boolean> {
    if (!this.isCurrent(gen, "starting")) return false;
    if (this.isRoomOver(result) || result.error === "auth_required") {
      this.handleReadFailure(result);
      return false;
    }
    if (result.outcome === "acknowledged") return true;
    if (result.outcome === "rejected") {
      this.hint = result.hint ?? "";
      this.end("rejected", true);
      return false;
    }

    const read = await this.api.getPlaylist(this.roomId, this.ownList());
    if (!this.isCurrent(gen, "starting")) return false;
    if (this.isRoomOver(read) || read.error === "auth_required") {
      this.handleReadFailure(read);
      return false;
    }
    const list = read.playlist;
    if (read.outcome === "acknowledged" && list) {
      if (command) {
        if (this.matchesPlay(read.reportedPlay, command)) return true;
      } else {
        // NCM 可能按当前歌曲旋转队列，按本端版本和锚点确认
        const anchor = this.ownList().anchor;
        const sameVersion = list.versions.some(
          (v) => v.userId === this.me && v.version === FIRST_LIST_VERSION,
        );
        const unchanged = !list.displayChanged && list.display.length === 0;
        if (sameVersion && (unchanged || list.display.includes(anchor))) return true;
      }
    }
    this.hooks.onSavedRoomChange?.({ roomId: this.roomId, accountId: this.me, joining: false });
    this.end("failed", false, true);
    return false;
  }

  /** 加入好友的一起听房间，按实际入口上报邀请来源 */
  public async join(
    invite: TogetherInvite,
    refer: TogetherInviteRefer = "inbox_invite",
  ): Promise<boolean> {
    const uid = this.player.getAccountId();
    if (
      this.state !== "idle" ||
      !uid ||
      !isValidTogetherUserId(uid) ||
      !isValidTogetherRoomId(invite.roomId) ||
      !isValidTogetherUserId(invite.inviterId) ||
      invite.inviterId === uid
    ) {
      return false;
    }
    const gen = this.begin();
    this.joining = true;
    this.roomId = invite.roomId;
    this.inviterId = invite.inviterId;
    this.emitChange();

    const checked = await this.api.checkRoom(this.roomId);
    if (!this.isCurrent(gen, "starting")) return false;
    if (checked.outcome !== "acknowledged") {
      this.hint = checked.hint ?? "";
      this.end(checked.outcome === "rejected" ? "rejected" : "failed", false);
      return false;
    }
    if (checked.joinable !== true) {
      this.end("not_joinable", false);
      return false;
    }

    const accepted = await this.api.acceptInvitation(this.roomId, this.inviterId, refer);
    if (!this.isCurrent(gen, "starting")) return false;
    if (accepted.outcome !== "acknowledged" || !accepted.room) {
      this.hint = accepted.hint ?? "";
      this.end(accepted.outcome === "rejected" ? "rejected" : "failed", false);
      return false;
    }

    this.creatorId = accepted.room.creatorId ?? this.inviterId;
    this.members = accepted.room.members;
    return this.readRoom(gen);
  }

  /** 应用重启后恢复之前所在的房间（无需再次 accept） */
  public async resume(saved: TogetherSavedRoom): Promise<boolean> {
    const uid = this.player.getAccountId();
    if (
      this.state !== "idle" ||
      !uid ||
      !isValidTogetherUserId(uid) ||
      saved.accountId !== uid ||
      !isValidTogetherRoomId(saved.roomId)
    ) {
      return false;
    }
    const gen = this.begin();
    this.joining = saved.joining;
    this.resuming = true;
    this.roomId = saved.roomId;
    this.emitChange();
    this.hooks.onSavedRoomChange?.(saved);
    return this.tryResume(gen, 2);
  }

  /** 每次恢复都重新核对账号和房间，避免重试期间房间已变更 */
  private async tryResume(gen: number, retries: number): Promise<boolean> {
    if (!this.isCurrent(gen, "starting") || this.player.getAccountId() !== this.me) return false;
    const status = await this.api.getStatus();
    if (!this.isCurrent(gen, "starting")) return false;
    if (status.outcome !== "acknowledged") {
      this.handleStartFailure(status, gen, retries);
      return false;
    }
    if (status.inRoom !== true || !status.room || status.room.id !== this.roomId) {
      this.end("room_ended", false);
      return false;
    }
    this.creatorId = status.room.creatorId ?? (this.joining ? "" : this.me);
    this.members = status.room.members;
    return this.readRoom(gen, retries);
  }

  /** 退出请求丢失回执时只读核实，不重复提交结束房间的请求 */
  private async confirmLeave(roomId: string, gen: number): Promise<TogetherCallResult> {
    const result = await this.api.endRoom(roomId);
    if (result.outcome !== "unknown" || !this.isCurrent(gen, "leaving")) return result;
    const status = await this.api.getStatus();
    if (status.outcome === "acknowledged" && status.inRoom === false) return status;
    return status.error === "auth_required" ? status : result;
  }

  /** 仅在确认退出后清除房间记录并允许切房，超时或拒绝时恢复原会话 */
  public async leave(): Promise<boolean> {
    if (this.state !== "active" || !this.roomId) return false;
    const roomId = this.roomId;
    const queueDebouncing = this.replaceTimer !== null;
    const gen = ++this.generation;
    this.stopTimers();
    this.state = "leaving";
    this.emitChange();
    const timeout = new Promise<TogetherCallResult>((resolve) => {
      const timer = setTimeout(
        () => resolve({ outcome: "unknown", error: "network" }),
        this.timing.leaveMs,
      );
      this.cancelLeave = () => {
        clearTimeout(timer);
        resolve({ outcome: "unknown", error: "network" });
      };
    });
    const result = await Promise.race([this.confirmLeave(roomId, gen), timeout]);
    if (!this.isCurrent(gen, "leaving")) return false;
    this.stopTimers();
    if (result.outcome === "acknowledged" || this.isRoomOver(result)) {
      this.end("left", false);
      return true;
    }
    if (result.error === "auth_required") {
      this.end("signed_out", false);
      return false;
    }
    // 原请求的回调已过期，已发出的操作需要核实，未发出的操作继续等待防抖
    this.unconfirmedReplace ??= this.replacing;
    this.resetInFlight();
    this.activate(
      gen,
      result.outcome !== "unknown" && !this.unconfirmedPlay && !this.unconfirmedReplace,
    );
    if (queueDebouncing) this.scheduleReplace();
    if (this.pendingOut) this.scheduleReport();
    return false;
  }

  /** 关闭应用时静默停机，不退出服务端房间以便下次启动自动恢复 */
  public close(): void {
    this.generation++;
    this.stopTimers();
    this.state = "idle";
    this.roomId = "";
    this.creatorId = "";
    this.inviterId = "";
    this.members = [];
    this.remoteAcceptedIds.clear();
    this.resetPendingWork();
  }

  /** 账号变更或登出时终止房间 */
  public onAccountChanged(accountId: string | null): void {
    if (this.state === "idle") return;
    if (!accountId || accountId !== this.me) {
      this.end("signed_out", false);
    }
  }

  /** 本地播放器状态变化入口 */
  public onPlaybackChanged(snapshot: TogetherLocalSnapshot): void {
    const old = this.local;
    this.local = snapshot;
    if (this.state !== "active") return;
    void this.tryFlushPendingSeek();
    if (!isValidTogetherSongId(snapshot.songId)) {
      if (
        snapshot.ineligibleReason &&
        snapshot.ineligibleReason !== "invalid_id" &&
        (old.songId !== "" || old.ineligibleReason !== snapshot.ineligibleReason)
      ) {
        this.pendingOut = null;
        this.unconfirmedPlay = null;
        this.hooks.onIneligibleTrack?.(snapshot.ineligibleReason);
      }
      return;
    }

    if (!this.isExpecting()) this.expect = null;

    let action: TogetherPlayAction | null = null;
    let trigger: TogetherTrigger = "MANUAL";

    if (snapshot.songId !== old.songId) {
      const order = this.localOrder();
      const oldIdx = order.indexOf(old.songId);
      const nearEnd =
        oldIdx >= 0 &&
        order[(oldIdx + 1) % order.length] === snapshot.songId &&
        old.durationMs > 0 &&
        old.positionMs >= old.durationMs - 3000;
      const ended = snapshot.autoEnded || nearEnd;
      action = ended ? "NEXT" : "GOTO";
      trigger = ended ? "AUTO" : "MANUAL";
    } else if (snapshot.playing !== old.playing) {
      action = snapshot.playing ? "PLAY" : "PAUSE";
    } else if (snapshot.seekRevision > old.seekRevision) {
      action = "PROGRESS";
    }

    if (!action) {
      if (this.expect) this.settle(snapshot);
      return;
    }

    if (this.expect && this.isExpecting()) {
      const same = snapshot.songId === this.expect.songId;
      let absorbed = false;
      if (action === "GOTO" || action === "NEXT") {
        absorbed = same;
      } else if (action === "PROGRESS") {
        absorbed = same && this.expect.seeking;
        if (absorbed) this.expect.seeking = false;
      } else {
        absorbed = same && snapshot.playing === this.expect.playing;
      }
      if (absorbed) {
        this.settle(snapshot);
        return;
      }
    }

    this.expect = null;
    if (
      !this.roomOrder().includes(snapshot.songId) &&
      !this.localOrder().includes(snapshot.songId)
    ) {
      return;
    }

    // 防抖期间暂停、续播或拖动不能覆盖尚未送出的切歌意图。
    const switching =
      this.pendingOut?.action === "GOTO" || this.pendingOut?.action === "NEXT"
        ? this.pendingOut
        : null;
    if (
      switching &&
      switching.target === snapshot.songId &&
      action !== "GOTO" &&
      action !== "NEXT"
    ) {
      action = switching.action;
      trigger = switching.trigger;
    }
    const former =
      switching?.former ?? (isValidTogetherSongId(old.songId) ? old.songId : snapshot.songId);

    this.unconfirmedPlay = null;
    this.pendingOut = {
      roomId: this.roomId,
      action,
      former,
      target: snapshot.songId,
      status: snapshot.playing ? "PLAY" : "PAUSE",
      progressMs: clampProgress(snapshot.positionMs),
      trigger,
    };
    this.scheduleReport();
  }

  /** 本地播放队列或播放模式变更入口 */
  public onQueueChanged(): void {
    if (this.state !== "active" || this.rebuilding) return;
    if (
      !this.replacing &&
      this.replaceTimer === null &&
      this.unconfirmedReplace === null &&
      this.inStep()
    )
      return;
    this.scheduleReplace();
  }

  /** 供单测主动触发一次 poll（生产由定时器调用） */
  public async pollOnce(): Promise<void> {
    if (
      this.state !== "active" ||
      this.polling ||
      this.replacing ||
      this.replaceTimer !== null ||
      this.sendingPlay ||
      this.reportTimer !== null
    )
      return;
    const gen = this.generation;
    const revision = this.queueRevision;
    const seq = this.clientSeq;
    const stillCurrent = () =>
      this.isCurrent(gen, "active") &&
      revision === this.queueRevision &&
      seq === this.clientSeq &&
      this.reportTimer === null;
    this.polling = true;
    try {
      const r = await this.api.getPlaylist(this.roomId, this.ownList());
      if (!stillCurrent()) return;
      if (r.outcome !== "acknowledged" || !r.playlist) {
        this.handleReadFailure(r);
        return;
      }
      let list = r.playlist;
      let reported = r.reportedPlay;
      let remotePlay = this.remoteCommand(reported, list);
      // 两次轮询间可能先切歌再暂停或拖动。跨曲的非导航指令必须用完整快照核实。
      if (remotePlay && this.needsFullSnapshot(remotePlay, list)) {
        const full = await this.api.getPlaylist(this.roomId);
        if (!stillCurrent()) return;
        if (full.outcome !== "acknowledged" || !full.playlist) {
          this.handleReadFailure(full);
          return;
        }
        if (
          full.reportedPlay &&
          full.reportedPlay.serverSeq >= remotePlay.serverSeq &&
          full.playlist.display.length > 0
        ) {
          list = full.playlist;
          reported = full.reportedPlay;
          remotePlay = this.remoteCommand(reported, list);
        } else {
          // 补读可能来自滞后的副本，不能提前消费这条尚未确认的序号
          reported = undefined;
          remotePlay = null;
        }
      }
      this.lastOk = this.clock();
      if (!this.unconfirmedPlay) this.setConnected(true);
      const accepted = await this.applyList(list, remotePlay, gen);
      if (!accepted || !stillCurrent()) return;
      const confirmed =
        this.unconfirmedPlay && this.matchesPlay(reported, this.unconfirmedPlay.command);
      if (reported) this.serverSeq = Math.max(this.serverSeq, reported.serverSeq);
      if (remotePlay || confirmed) {
        this.unconfirmedPlay = null;
        this.setConnected(true);
        if (remotePlay) await this.applyPlay(remotePlay, false, gen);
      } else if (this.unconfirmedPlay) {
        await this.reconcilePlay(gen);
      }
    } finally {
      if (gen === this.generation) this.polling = false;
    }
  }

  /** 供单测主动触发一次成员状态刷新 */
  public async refreshStatusOnce(): Promise<void> {
    if (this.state !== "active" || this.statusing) return;
    const gen = this.generation;
    this.statusing = true;
    try {
      const r = await this.api.getStatus();
      if (!this.isCurrent(gen, "active") || r.outcome !== "acknowledged") return;
      if (r.inRoom === false || (r.room && r.room.id !== this.roomId)) {
        this.end("room_ended", false);
        return;
      }
      if (r.room) {
        const nextCreator = r.room.creatorId ?? this.creatorId;
        if (!membersEqual(r.room.members, this.members) || nextCreator !== this.creatorId) {
          this.members = r.room.members;
          this.creatorId = nextCreator;
          this.emitChange();
        }
      }
    } finally {
      if (gen === this.generation) this.statusing = false;
    }
  }

  /** 供单测主动触发一次心跳 */
  public async heartbeatOnce(): Promise<void> {
    if (this.state !== "active" || this.beating) return;
    const order = this.roomOrder();
    const current = this.player.getPlaybackSnapshot();
    const songId = order.includes(current.songId) ? current.songId : (order[0] ?? "");
    if (!isValidTogetherSongId(songId)) return;

    const gen = this.generation;
    const sentAt = this.clock();
    const progressMs = current.songId === songId ? clampProgress(current.positionMs) : 0;
    this.beating = true;
    try {
      const r = await this.api.sendHeartbeat({
        roomId: this.roomId,
        songId,
        status: current.playing ? "PLAY" : "PAUSE",
        progressMs,
        versions: this.versions,
      });
      if (!this.isCurrent(gen, "active")) return;
      if (this.isRoomOver(r) || r.heartbeatAccepted === false) {
        this.hint = r.hint ?? "";
        this.end("room_ended", false);
        return;
      }
      if (r.outcome === "acknowledged" && r.serverTimeMs !== undefined) {
        const midpoint = sentAt + Math.floor((this.clock() - sentAt) / 2);
        this.serverClockOffset = r.serverTimeMs - midpoint;
      }
    } finally {
      if (gen === this.generation) this.beating = false;
    }
  }

  /** 进入新会话前清除旧房间的请求状态 */
  private begin(): number {
    const gen = ++this.generation;
    this.stopTimers();
    this.state = "starting";
    this.joining = false;
    this.resuming = false;
    this.me = this.player.getAccountId() ?? "";
    this.creatorId = "";
    this.inviterId = "";
    this.roomId = "";
    this.members = [];
    this.connected = true;
    this.lastOk = this.clock();
    this.hint = "";
    this.lastReason = null;
    this.display = [];
    this.random = [];
    this.remoteAcceptedIds.clear();
    this.mode = "ORDER_LOOP";
    this.versions = [];
    this.serverSeq = -1;
    this.clientSeq = 0;
    this.recentPlays.length = 0;
    this.serverClockOffset = null;
    this.resetPendingWork();
    this.local = this.player.getPlaybackSnapshot();
    return gen;
  }

  /** 会话版本已更新时释放旧请求的锁，保留仍需确认的操作 */
  private resetInFlight(): void {
    this.polling = false;
    this.statusing = false;
    this.beating = false;
    this.replacing = null;
    this.rebuildingRevision = null;
    this.rebuilding = false;
    this.expect = null;
    this.pendingSeek = null;
    this.sendingPlay = false;
  }

  /** 停止或切换会话时清空旧房间的全部待处理操作 */
  private resetPendingWork(): void {
    this.resetInFlight();
    this.pendingOut = null;
    this.unconfirmedPlay = null;
    this.unconfirmedReplace = null;
  }

  /** 恢复期间短暂读失败时有限重试，连接超时后保留恢复记录 */
  private handleStartFailure(result: TogetherCallResult, gen: number, retries: number): void {
    if (this.resuming && result.outcome === "unknown") {
      if (retries > 0) {
        this.resumeTimer = setTimeout(() => {
          this.resumeTimer = null;
          void this.tryResume(gen, retries - 1);
        }, this.timing.pollMs);
      } else {
        this.end("connection_lost", false, true);
      }
      return;
    }
    this.hint = result.hint ?? "";
    if (this.isRoomOver(result)) this.end("room_ended", false);
    else this.end(result.outcome === "rejected" ? "rejected" : "failed", false);
  }

  /** 加入或恢复时读取房间快照，读失败只处理本地状态 */
  private async readRoom(gen: number, retries = 0): Promise<boolean> {
    const r = await this.api.getPlaylist(this.roomId);
    if (!this.isCurrent(gen, "starting")) return false;
    if (r.outcome !== "acknowledged" || !r.playlist) {
      this.handleStartFailure(r, gen, retries);
      return false;
    }
    const order = effectiveOrder(
      r.playlist.display,
      r.playlist.random,
      r.playlist.mode ?? "ORDER_LOOP",
    );
    if (order.length === 0) {
      if (!r.playlist.displayChanged && !r.playlist.replace) {
        this.handleStartFailure({ outcome: "unknown", error: "invalid_response" }, gen, retries);
        return false;
      }
      this.end("empty_room", false);
      return false;
    }
    const accepted = await this.applyList(r.playlist, r.reportedPlay ?? null, gen);
    if (!accepted || !this.isCurrent(gen, "starting")) return false;
    if (r.reportedPlay) {
      await this.applyPlay(r.reportedPlay, true, gen);
      if (!this.isCurrent(gen, "starting")) return false;
    }
    if (!this.resuming) {
      void this.api.sendSyncNotice(this.roomId);
    }
    this.activate(gen);
    return true;
  }

  /** 开启同步定时器，退出失败时复用当前房间和已确认的版本 */
  private activate(gen: number, connected = true): void {
    if (!this.isCurrent(gen, "starting") && !this.isCurrent(gen, "leaving")) return;
    this.state = "active";
    this.lastOk = this.clock();
    this.connected = connected;
    this.pollTimer = setInterval(() => void this.pollOnce(), this.timing.pollMs);
    this.statusTimer = setInterval(() => void this.refreshStatusOnce(), this.timing.statusMs);
    this.beatTimer = setInterval(() => void this.heartbeatOnce(), this.timing.heartbeatMs);
    this.emitChange();
    this.hooks.onSavedRoomChange?.(this.getSavedRoom());
    void this.heartbeatOnce();
  }

  private isRoomOver(r: TogetherCallResult): boolean {
    return (
      (r.outcome === "rejected" && r.providerCode === TOGETHER_ROOM_ENDED_CODE) ||
      r.resultType === "ERROR_ROOM_INVALID"
    );
  }

  private handleReadFailure(r: TogetherCallResult): void {
    if (r.error === "auth_required") {
      this.end("signed_out", false);
      return;
    }
    if (this.isRoomOver(r)) {
      this.hint = r.hint ?? "";
      this.end("room_ended", false);
      return;
    }
    const elapsed = this.clock() - this.lastOk;
    if (elapsed >= this.timing.lostMs) {
      this.end("connection_lost", false, true);
      return;
    }
    if (elapsed >= 2 * this.timing.pollMs) {
      this.setConnected(false);
    }
  }

  private setConnected(value: boolean): void {
    if (this.connected === value) return;
    this.connected = value;
    this.emitChange();
  }

  /** 收尾本地会话，可选清理刚创建的空房间或保留待恢复记录 */
  private end(reason: TogetherEndReason, sendEnd: boolean, keepSaved = false): void {
    const oldRoom = this.roomId;
    const savedHint = this.hint;
    this.generation++;
    this.stopTimers();
    this.state = "idle";
    this.joining = false;
    this.resuming = false;
    this.roomId = "";
    this.creatorId = "";
    this.inviterId = "";
    this.members = [];
    this.connected = true;
    this.display = [];
    this.random = [];
    this.remoteAcceptedIds.clear();
    this.versions = [];
    this.resetPendingWork();
    this.lastReason = reason;

    if (sendEnd && oldRoom) {
      void this.api.endRoom(oldRoom);
    }
    if (!keepSaved) this.hooks.onSavedRoomChange?.(null);
    this.emitChange();
    this.hooks.onEnded?.(reason, savedHint);
  }

  /** 退出会话时一并取消待执行的恢复重试 */
  private stopTimers(): void {
    if (this.pollTimer) clearInterval(this.pollTimer);
    if (this.statusTimer) clearInterval(this.statusTimer);
    if (this.beatTimer) clearInterval(this.beatTimer);
    if (this.reportTimer) clearTimeout(this.reportTimer);
    if (this.replaceTimer) clearTimeout(this.replaceTimer);
    this.cancelLeave?.();
    if (this.resumeTimer) clearTimeout(this.resumeTimer);
    this.pollTimer = null;
    this.statusTimer = null;
    this.beatTimer = null;
    this.reportTimer = null;
    this.replaceTimer = null;
    this.cancelLeave = null;
    this.resumeTimer = null;
  }

  private sinceServer(serverSeq: number, first: boolean): number {
    if (serverSeq <= 0 || (this.serverClockOffset === null && !first)) return 0;
    const raw = this.clock() + (this.serverClockOffset ?? 0) - serverSeq;
    const cap = first ? TOGETHER_PROGRESS_MAX : 10_000;
    return Math.max(0, Math.min(cap, raw));
  }

  private roomOrder(): string[] {
    return effectiveOrder(this.display, this.random, this.mode);
  }

  /** 即使实际播放顺序未变，随机模式及关闭随机后恢复的原序也需要同步 */
  private inStep(
    local = this.localList(),
    expected = this.roomOrder().slice(0, TOGETHER_SONGS_MAX),
  ): boolean {
    if (local.mode !== this.mode) return false;
    if (this.mode !== "RANDOM") return arraysEqual(local.display, expected);
    if (!arraysEqual(local.random, expected)) return false;
    const display = displayIndices(expected, this.display).map((i) => expected[i]);
    return arraysEqual(local.display, display);
  }

  private syncRemoteAcceptedIds(): void {
    this.remoteAcceptedIds.clear();
    for (const id of this.display) this.remoteAcceptedIds.add(id);
    for (const id of this.random) this.remoteAcceptedIds.add(id);
  }

  /** 接受同一快照中的歌单与播放指令，拒绝回退到已确认版本之前 */
  private async applyList(
    p: TogetherPlaylist,
    play: TogetherReportedPlay | null,
    gen: number,
  ): Promise<boolean> {
    const stale = p.versions.some((v) =>
      this.versions.some((known) => known.userId === v.userId && known.version > v.version),
    );
    if (stale || this.replacing || this.replaceTimer !== null) return false;
    if (p.versions.length > 0) this.versions = p.versions;
    if (p.displayChanged || p.display.length > 0) this.display = [...p.display];
    if (p.randomChanged || p.random.length > 0) this.random = [...p.random];
    if (p.mode) this.mode = p.mode;
    this.syncRemoteAcceptedIds();

    const order = this.roomOrder().slice(0, TOGETHER_SONGS_MAX);
    const validPlay = play?.target && !order.includes(play.target) ? null : play;
    const pending = this.unconfirmedReplace;
    if (pending) {
      this.unconfirmedReplace = null;
      if (this.queueRevision !== pending.revision) {
        this.scheduleReplace();
        return false;
      }
      // 服务端可能对已提交的队列去重或旋转，优先根据版本确认
      const mine = p.versions.find((v) => v.userId === this.me);
      const confirmed = mine ? mine.version === pending.version : this.inStep();
      if (!confirmed || validPlay || !this.pendingOut || !order.includes(this.pendingOut.target)) {
        this.pendingOut = null;
      }
    }

    const revision = this.queueRevision;
    const queue = this.player.getQueueSnapshot();
    // 入房时清除异源曲目，播放中的长队列仍允许只同步当前窗口
    const needsCleanup =
      this.state === "starting" &&
      (queue.tracks.length !== order.length ||
        (this.mode === "RANDOM" && queue.originalTracks?.length !== order.length));
    if (
      order.length > 0 &&
      (queue.fmMode || needsCleanup || !this.inStep(this.localList(queue), order))
    ) {
      this.rebuildingRevision = revision;
      try {
        await this.rebuild(order, this.mode, validPlay, gen);
      } finally {
        if (gen === this.generation) this.rebuildingRevision = null;
      }
    } else if (this.state === "starting" && this.resuming && !validPlay?.target) {
      // 冷启动时队列可能已恢复，但音频尚未加载。没有播放指令时保留暂停态。
      const local = this.player.getPlaybackSnapshot();
      if (local.state === "idle" && !local.loading && !local.songId) {
        const index = queue.tracks[queue.playIndex] ? queue.playIndex : 0;
        await this.player.applyTrack(index, validPlay?.status === "PLAY", validPlay?.progressMs);
      }
    }
    // 重建期间发生的播放操作可能已过防抖窗口，待新列表就绪后仅上报最新一次。
    if (this.pendingOut && revision === this.queueRevision && this.isCurrent(gen, "active")) {
      if (!this.reportTimer) await this.flushLocalPlay();
      return false;
    }
    return true;
  }

  /** 异步获取详情期间若本地编辑队列则放弃旧重建 */
  private async rebuild(
    order: string[],
    mode: TogetherPlayMode,
    play: TogetherReportedPlay | null,
    gen: number,
  ): Promise<void> {
    const revision = this.queueRevision;
    const tracks = await this.resolveTracks(order);
    if (gen !== this.generation || revision !== this.queueRevision) return;
    if (this.state !== "active" && this.state !== "starting") return;

    this.local = this.player.getPlaybackSnapshot();
    // 取详情期间用户已在新列表内切歌、暂停或拖动，旧快照只更新列表。
    if (this.pendingOut?.target === this.local.songId && order.includes(this.local.songId)) {
      play = null;
    }
    let start = 0;
    if (play && order.includes(play.target)) {
      start = order.indexOf(play.target);
    } else if (order.includes(this.local.songId)) {
      start = order.indexOf(this.local.songId);
    }

    const repeatMode: RepeatMode = mode === "SINGLE_LOOP" ? "one" : "list";
    if (!play || play.target !== order[start]) {
      this.pendingSeek = null;
    }

    const keepActive =
      isValidTogetherSongId(this.local.songId) && order[start] === this.local.songId;
    const on = play ? play.status === "PLAY" : this.local.playing;

    if (!keepActive) {
      this.expect = {
        songId: order[start],
        playing: on,
        until: this.clock() + this.timing.settleMs,
        seeking: false,
      };
    }

    this.rebuilding = true;
    try {
      const originalOrder = mode === "RANDOM" ? displayIndices(order, this.display) : undefined;
      const res = await this.player.applyQueue(
        tracks,
        start,
        repeatMode,
        keepActive,
        on,
        originalOrder,
      );
      if (gen !== this.generation) return;
      if (res.keptActive) {
        this.local = this.player.getPlaybackSnapshot();
        return;
      }
      if (!res.ok) return;
      this.local = this.player.getPlaybackSnapshot();
      if (!on && this.local.playing) {
        await this.player.pause();
      }
    } finally {
      if (gen === this.generation) this.rebuilding = false;
    }
  }

  /** 在重建队列前过滤旧指令和本端回显，避免过期目标借队列重建切歌 */
  private remoteCommand(
    play: TogetherReportedPlay | undefined,
    list: TogetherPlaylist,
  ): TogetherReportedPlay | null {
    if (!play || play.serverSeq <= 0 || play.serverSeq <= this.serverSeq) return null;
    if (this.recentPlays.some((sent) => this.matchesPlay(play, sent))) return null;
    const order = this.orderAfterUpdate(list);
    const current = this.player.getPlaybackSnapshot().songId;
    if (!order.includes(play.target || current)) return null;
    // 服务端旋转列表时可能把刚发出的同曲 GOTO 归一化到零进度。
    const last = this.recentPlays.at(-1);
    if (
      play.userId === this.me &&
      play.action === "GOTO" &&
      play.progressMs === 0 &&
      last?.action === "GOTO" &&
      last.target === current &&
      play.target === current &&
      play.status === last.status &&
      !arraysEqual(order, this.roomOrder())
    )
      return null;
    return play;
  }

  /** 预览差量合并后的播放顺序，不提前修改已确认的队列 */
  private orderAfterUpdate(list: TogetherPlaylist): string[] {
    return effectiveOrder(
      list.displayChanged || list.display.length ? list.display : this.display,
      list.randomChanged || list.random.length ? list.random : this.random,
      list.mode ?? this.mode,
    ).slice(0, TOGETHER_SONGS_MAX);
  }

  /** 当前曲已移除或收到明确切歌时，已有足够信息确定目标曲 */
  private needsFullSnapshot(play: TogetherReportedPlay, list: TogetherPlaylist): boolean {
    const current = this.player.getPlaybackSnapshot().songId;
    return Boolean(
      play.target &&
      play.target !== current &&
      play.action !== "GOTO" &&
      play.action !== "NEXT" &&
      play.action !== "PREVIOUS" &&
      this.orderAfterUpdate(list).includes(current),
    );
  }

  /** 在房间与播放器队列都包含目标时应用已过滤的播放指令或初始快照 */
  private async applyPlay(c: TogetherReportedPlay, force: boolean, gen: number): Promise<void> {
    if (force) this.serverSeq = Math.max(this.serverSeq, c.serverSeq);
    if (force && c.userId === this.me) {
      // 重启恢复时从服务端最后收到的本端指令继续编号
      this.clientSeq = Math.max(this.clientSeq, c.clientSeq + 1);
    }
    this.local = this.player.getPlaybackSnapshot();
    const target = c.target || this.local.songId;
    if (!isValidTogetherSongId(target) || !this.roomOrder().includes(target)) return;
    const idx = this.player
      .getQueueSnapshot()
      .tracks.findIndex((track) => track.id === target && this.isTrackAllowedInSession(track));
    if (idx < 0) return;

    const on = c.status === "PLAY";
    const position = clampProgress(c.progressMs + (on ? this.sinceServer(c.serverSeq, force) : 0));
    this.expect = {
      songId: target,
      playing: on,
      until: this.clock() + this.timing.settleMs,
      seeking: false,
    };

    if (target !== this.local.songId) {
      this.pendingSeek = { songId: target, positionMs: position, at: this.clock(), playing: on };
      await this.player.applyTrack(idx, on, position);
      if (gen !== this.generation) return;
      this.local = this.player.getPlaybackSnapshot();
    } else {
      const drift = Math.abs(this.local.positionMs - position);
      // 同曲绝对定位也属于明确的拖动，不受普通播放状态的漂移阈值限制
      if (
        c.action === "PROGRESS" ||
        (c.action === "GOTO" && c.former === target) ||
        drift > this.timing.correctMs
      ) {
        this.pendingSeek = { songId: target, positionMs: position, at: this.clock(), playing: on };
      }
      if (on && !this.local.playing) {
        await this.player.play();
      } else if (!on && this.local.playing) {
        await this.player.pause();
      }
      if (gen !== this.generation) return;
      this.local = this.player.getPlaybackSnapshot();
    }
    await this.tryFlushPendingSeek();
  }

  private async tryFlushPendingSeek(): Promise<void> {
    if (
      !this.pendingSeek ||
      this.local.songId !== this.pendingSeek.songId ||
      this.local.loading ||
      (this.local.state !== "playing" && this.local.state !== "paused")
    ) {
      return;
    }
    const seek = this.pendingSeek;
    this.pendingSeek = null;
    const target = seek.positionMs + (seek.playing ? this.clock() - seek.at : 0);
    if (this.local.durationMs > 0 && target >= this.local.durationMs) return;
    if (Math.abs(this.local.positionMs - target) <= 300) return;

    if (!this.expect) {
      this.expect = {
        songId: this.local.songId,
        playing: this.local.playing,
        until: this.clock() + this.timing.settleMs,
        seeking: true,
      };
    } else {
      this.expect.until = this.clock() + this.timing.settleMs;
      this.expect.seeking = true;
    }
    const ok = await this.player.seek(Math.max(0, Math.round(target)));
    if (ok) {
      this.local = this.player.getPlaybackSnapshot();
    }
    if (this.expect) {
      this.expect.seeking = false;
      this.settle(this.local);
    }
  }

  private isExpecting(): boolean {
    return this.expect !== null && this.clock() < this.expect.until;
  }

  private settle(s: TogetherLocalSnapshot): void {
    if (
      this.expect &&
      s.songId === this.expect.songId &&
      s.playing === this.expect.playing &&
      !this.expect.seeking &&
      !this.pendingSeek &&
      !s.loading &&
      (s.state === "playing" || s.state === "paused")
    ) {
      this.expect = null;
    }
  }

  private scheduleReport(): void {
    if (this.reportTimer) clearTimeout(this.reportTimer);
    this.reportTimer = setTimeout(() => {
      this.reportTimer = null;
      void this.flushLocalPlay();
    }, this.timing.reportMs);
  }

  /** 从编辑时刻起保护待上报的队列，合并连续修改 */
  private scheduleReplace(): void {
    this.queueRevision++;
    if (this.unconfirmedReplace !== null) return;
    if (this.replaceTimer) clearTimeout(this.replaceTimer);
    this.replaceTimer = setTimeout(() => {
      this.replaceTimer = null;
      void this.flushReplace();
    }, this.timing.replaceMs);
  }

  /** 等待队列确认后，按实际发送时的曲目和进度上报最新指令 */
  private async flushLocalPlay(retriesLeft = PLAY_RETRY_LIMIT): Promise<void> {
    if (!this.pendingOut || this.state !== "active" || this.sendingPlay) return;
    if (this.rebuildingRevision === this.queueRevision) return;
    if (this.replacing || this.replaceTimer !== null || this.unconfirmedReplace !== null) return;
    if (!this.inStep()) {
      this.scheduleReplace();
      return;
    }
    const payload = this.pendingOut;
    this.pendingOut = null;
    const current = this.player.getPlaybackSnapshot();
    if (current.songId !== payload.target || !this.roomOrder().includes(payload.target)) return;
    const gen = this.generation;
    const progressMs = clampProgress(current.positionMs);
    const command: TogetherPlayPayload = {
      ...payload,
      // 桌面端把拖回开头编码为当前曲的绝对定位。
      action: payload.action === "PROGRESS" && payload.progressMs === 0 ? "GOTO" : payload.action,
      progressMs,
      clientSeq: this.clientSeq++,
    };
    this.sendingPlay = true;
    this.unconfirmedPlay = { command, retriesLeft };
    try {
      const result = await this.reportPlay(command);
      if (!this.isCurrent(gen, "active")) return;
      if (this.isRoomOver(result) || result.error === "auth_required") {
        this.handleReadFailure(result);
        return;
      }
      if (this.unconfirmedPlay?.command === command) {
        if (result.outcome === "acknowledged") {
          this.unconfirmedPlay = null;
          this.setConnected(true);
        } else {
          if (result.outcome === "rejected") this.unconfirmedPlay.retriesLeft = 0;
          this.setConnected(false);
        }
      }
    } finally {
      if (gen === this.generation) this.sendingPlay = false;
    }
    // 上报串行执行，等待期间的连续操作仅保留最后一次
    if (this.pendingOut && !this.reportTimer) await this.flushLocalPlay();
  }

  /** 同账号可以从其他设备控制房间，只排除本端实际发送过的指令 */
  private reportPlay(command: TogetherPlayPayload): Promise<TogetherCallResult> {
    this.recentPlays.push(command);
    if (this.recentPlays.length > RECENT_PLAY_LIMIT) this.recentPlays.shift();
    return this.api.reportPlay(command);
  }

  /** 回显须来自比操作前更新的服务端快照，避免重启后旧指令误确认 */
  private matchesPlay(
    play: TogetherReportedPlay | undefined,
    command: TogetherPlayPayload,
  ): boolean {
    return (
      play?.userId === this.me &&
      play.serverSeq > this.serverSeq &&
      play.clientSeq === command.clientSeq &&
      play.target === command.target &&
      play.progressMs === command.progressMs &&
      play.status === command.status &&
      play.action === command.action
    );
  }

  /** 读回未确认且没有新的可执行指令时，仅补发仍然有效的本地意图 */
  private async reconcilePlay(gen: number): Promise<void> {
    const pending = this.unconfirmedPlay;
    if (!pending) return;
    this.unconfirmedPlay = null;
    const { command, retriesLeft } = pending;
    const current = this.player.getPlaybackSnapshot();
    if (
      current.songId !== command.target ||
      current.playing !== (command.status === "PLAY") ||
      !this.roomOrder().includes(command.target)
    ) {
      this.setConnected(true);
      return;
    }
    if (retriesLeft === 0) {
      // 不无限补发，也不能在指令没有送达时继续显示已同步
      this.end("failed", false, true);
      return;
    }
    // 避免相对切歌动作重复执行，重试时直接定位到目标歌曲
    const relative = command.action === "NEXT" || command.action === "PREVIOUS";
    this.pendingOut = { ...command, action: relative ? "GOTO" : command.action };
    await this.flushLocalPlay(retriesLeft - 1);
    if (this.isCurrent(gen, "active") && !this.unconfirmedPlay) this.setConnected(true);
  }

  /** 串行提交本地队列，收到确认才推进版本并放行切歌指令 */
  private async flushReplace(): Promise<void> {
    if (this.state !== "active" || this.replacing || this.unconfirmedReplace !== null) return;
    const list = this.localList();
    if (list.display.length === 0) {
      this.pendingOut = null;
      return;
    }
    if (this.inStep(list)) {
      if (!this.reportTimer) await this.flushLocalPlay();
      return;
    }

    const gen = this.generation;
    const revision = this.queueRevision;
    const previous = this.versions.find((v) => v.userId === this.me);
    const version = previous ? previous.version + 1 : FIRST_LIST_VERSION;
    const nextVersions = this.versions.filter((v) => v.userId !== this.me);
    nextVersions.push({ userId: this.me, version });

    this.replacing = { revision, version };
    try {
      const result = await this.api.reportReplaceQueue({
        roomId: this.roomId,
        list,
        commandType:
          list.mode !== this.mode && arraysEqual(list.display, this.display)
            ? "PLAYMODE_CHANGE"
            : "REPLACE",
        versions: nextVersions,
        clientSeq: this.clientSeq++,
      });
      if (!this.isCurrent(gen, "active")) return;
      if (result.outcome === "acknowledged") {
        this.display = [...list.display];
        this.random = [...list.random];
        this.mode = list.mode;
        this.versions = nextVersions;
        this.syncRemoteAcceptedIds();
      } else {
        if (result.outcome === "unknown") {
          this.unconfirmedReplace = this.replacing;
          this.setConnected(false);
        } else if (this.queueRevision === revision) {
          this.pendingOut = null;
        }
        this.handleReadFailure(result);
      }
    } finally {
      if (gen === this.generation) this.replacing = null;
    }

    if (
      !this.isCurrent(gen, "active") ||
      this.unconfirmedReplace !== null ||
      this.replaceTimer !== null
    )
      return;
    if (revision !== this.queueRevision) {
      // 在请求返回前，后续编辑的防抖时间已经过去
      await this.flushReplace();
    } else if (!this.reportTimer && this.inStep()) {
      await this.flushLocalPlay();
    }
  }

  /** 提取当前实际播放顺序中可参与一起听的窗口 */
  private localOrder(q = this.player.getQueueSnapshot()): string[] {
    const allIds: string[] = [];
    let activePos = -1;
    for (let i = 0; i < q.tracks.length; i++) {
      const track = q.tracks[i];
      if (!this.isTrackAllowedInSession(track)) continue;
      if (i === q.playIndex) activePos = allIds.length;
      allIds.push(track.id);
      this.rememberTrack(track);
    }
    return windowAroundActive(allIds, activePos);
  }

  /** 按同一批曲目生成展示列表和随机列表，避免长队列分别截取后歌曲不一致 */
  private localList(q = this.player.getQueueSnapshot()): TogetherList {
    const mode: TogetherPlayMode =
      q.repeatMode === "one" ? "SINGLE_LOOP" : q.shuffleMode === "on" ? "RANDOM" : "ORDER_LOOP";

    const active = q.tracks[q.playIndex];
    const activeId = active && this.isTrackAllowedInSession(active) ? active.id : "";
    const currentIds = this.localOrder(q);
    let display = currentIds;
    const random = mode === "RANDOM" ? currentIds : [];

    if (mode === "RANDOM" && q.originalTracks && q.originalTracks.length > 0) {
      const origIds: string[] = [];
      for (const track of q.originalTracks) {
        if (this.isTrackAllowedInSession(track)) {
          origIds.push(track.id);
          this.rememberTrack(track);
        }
      }
      display = displayIndices(currentIds, origIds).map((i) => currentIds[i]);
    }

    const anchor = activeId && display.includes(activeId) ? activeId : (display[0] ?? "");
    const anchorPosition = anchor ? display.indexOf(anchor) : -1;

    return { anchor, anchorPosition, mode, display, random };
  }

  private ownList(): TogetherList {
    const anchor = this.roomOrder().includes(this.local.songId)
      ? this.local.songId
      : (this.display[0] ?? "");
    const anchorPosition = anchor ? this.display.indexOf(anchor) : -1;
    return {
      anchor,
      anchorPosition,
      mode: this.mode,
      display: [...this.display],
      random: [...this.random],
    };
  }

  private rememberTrack(track: Track): void {
    if (!this.isTrackAllowedInSession(track)) return;
    if (this.trackCache.has(track.id)) {
      this.trackCache.set(track.id, track);
      return;
    }
    if (this.trackCache.size >= TRACK_CACHE_LIMIT) {
      const oldest = this.trackCache.keys().next().value;
      if (oldest !== undefined) this.trackCache.delete(oldest);
    }
    this.trackCache.set(track.id, track);
  }

  private async resolveTracks(songIds: readonly string[]): Promise<Track[]> {
    const q = this.player.getQueueSnapshot();
    for (const t of q.tracks) this.rememberTrack(t);
    if (q.originalTracks) {
      for (const t of q.originalTracks) this.rememberTrack(t);
    }

    const missing: string[] = [];
    const seenMissing = new Set<string>();
    for (const id of songIds) {
      if (!this.trackCache.has(id) && !seenMissing.has(id)) {
        seenMissing.add(id);
        missing.push(id);
      }
    }

    for (let i = 0; i < missing.length; i += SONG_DETAIL_CHUNK_SIZE) {
      const chunk = missing.slice(i, i + SONG_DETAIL_CHUNK_SIZE);
      try {
        const fetched = await this.player.resolveTracksByIds(chunk);
        for (const t of fetched) this.rememberTrack(t);
      } catch {
        // 拉取部分详情失败时降级用占位曲目，保证队列顺序与同步不中断
      }
    }

    return songIds.map((id) => this.trackCache.get(id) ?? placeholderTrack(id));
  }

  private isCurrent(gen: number, expectedState: TogetherState): boolean {
    return this.generation === gen && this.state === expectedState;
  }

  private emitChange(): void {
    this.hooks.onStateChange?.(this.getView());
  }
}
