/**
 * NCM 双人一起听播放意图分类、本端回显识别与远端指令过滤
 */

import type {
  TogetherPlayAction,
  TogetherReportedPlay,
  TogetherTrigger,
} from "@shared/types/together";
import type { TogetherPlayPayload } from "@/apis/together/netease";
import { arraysEqual } from "./queueOrder";
import type { ExpectState, TogetherLocalSnapshot } from "./types";

const RECENT_PLAY_LIMIT = 32;

/** 将前后两次本地播放快照的差异归类为一起听指令 */
export const classifyLocalPlaybackChange = (
  oldSnap: TogetherLocalSnapshot,
  snapshot: TogetherLocalSnapshot,
  localOrder: readonly string[],
  isTrialAdvance: boolean,
): { action: TogetherPlayAction; trigger: TogetherTrigger } | null => {
  if (snapshot.songId !== oldSnap.songId) {
    const oldIdx = localOrder.indexOf(oldSnap.songId);
    const nearEnd =
      oldIdx >= 0 &&
      localOrder[(oldIdx + 1) % localOrder.length] === snapshot.songId &&
      oldSnap.durationMs > 0 &&
      oldSnap.positionMs >= oldSnap.durationMs - 3000;
    const ended = snapshot.autoEnded || nearEnd || isTrialAdvance;
    return { action: ended ? "NEXT" : "GOTO", trigger: ended ? "AUTO" : "MANUAL" };
  }
  if (snapshot.playing !== oldSnap.playing) {
    return { action: snapshot.playing ? "PLAY" : "PAUSE", trigger: "MANUAL" };
  }
  if (snapshot.seekRevision > oldSnap.seekRevision) {
    return { action: "PROGRESS", trigger: "MANUAL" };
  }
  return null;
};

/** 判断本地状态变化是否由尚未收敛的远端操作引起 */
export const shouldAbsorbExpected = (
  expect: ExpectState,
  action: TogetherPlayAction,
  snapshot: TogetherLocalSnapshot,
): boolean => {
  const same = snapshot.songId === expect.songId;
  if (action === "GOTO" || action === "NEXT") return same;
  if (action === "PROGRESS") {
    const absorbed = same && expect.seeking;
    if (absorbed) expect.seeking = false;
    return absorbed;
  }
  return same && snapshot.playing === expect.playing;
};

/** 两次轮询间可能先切歌再暂停或拖动，跨曲非导航指令须补读完整快照核实 */
export const needsFullSnapshotForPlay = (
  play: TogetherReportedPlay,
  nextOrder: readonly string[],
  currentSongId: string,
): boolean =>
  Boolean(
    play.target &&
    play.target !== currentSongId &&
    play.action !== "GOTO" &&
    play.action !== "NEXT" &&
    play.action !== "PREVIOUS" &&
    nextOrder.includes(currentSongId),
  );

/** 保留本房间最近发出的播放指令，用于识别延迟回显并区分同账号其他设备的操作 */
export class TogetherPlayTracker {
  private readonly recent: TogetherPlayPayload[] = [];

  /** 切换房间或结束会话时清空历史记录 */
  public clear(): void {
    this.recent.length = 0;
  }

  /** 记录本端实际发出的播放指令 */
  public record(command: TogetherPlayPayload): void {
    this.recent.push(command);
    if (this.recent.length > RECENT_PLAY_LIMIT) this.recent.shift();
  }

  /** 同一序号、动作和目标可能来自本机，进度归一化时仍需防止重复执行 */
  public sameIntent(play: TogetherReportedPlay, command: TogetherPlayPayload): boolean {
    return (
      play.clientSeq === command.clientSeq &&
      play.target === command.target &&
      play.status === command.status &&
      play.action === command.action
    );
  }

  /** 回显须来自比操作前更新的服务端快照，避免重启后旧指令误确认 */
  public matchesEcho(
    play: TogetherReportedPlay | undefined,
    me: string,
    serverSeq: number,
    command: TogetherPlayPayload,
  ): boolean {
    return (
      play?.userId === me &&
      play.serverSeq > serverSeq &&
      play.progressMs === command.progressMs &&
      this.sameIntent(play, command)
    );
  }

  /** 判断指令是否匹配本端近期已发出的某条操作 */
  public isRecentEcho(play: TogetherReportedPlay, me: string, serverSeq: number): boolean {
    return this.recent.some((sent) => this.matchesEcho(play, me, serverSeq, sent));
  }

  /** 原版推送只在外层带用户编号时，无法确定发送者，疑似本机回显时交由轮询核实 */
  public isAmbiguousOuterEcho(play: TogetherReportedPlay): boolean {
    if (play.userId) return false;
    return this.recent.some(
      (sent) =>
        this.sameIntent(play, sent) &&
        (play.progressMs === sent.progressMs || (play.action === "GOTO" && !play.progressMs)),
    );
  }

  /** 在重建队列前过滤旧指令、本端回显与服务端队列旋转导致的归零回显 */
  public filterRemote(
    play: TogetherReportedPlay | undefined,
    params: {
      me: string;
      serverSeq: number;
      currentSongId: string;
      roomOrder: readonly string[];
      nextOrder: readonly string[];
    },
  ): TogetherReportedPlay | null {
    if (!play || play.serverSeq <= 0 || play.serverSeq <= params.serverSeq) return null;
    if (this.isRecentEcho(play, params.me, params.serverSeq)) return null;
    if (!params.nextOrder.includes(play.target || params.currentSongId)) return null;
    // 服务端旋转列表时可能把刚发出的同曲 GOTO 归一化到零进度
    const last = this.recent.at(-1);
    if (
      play.userId === params.me &&
      play.action === "GOTO" &&
      play.progressMs === 0 &&
      last?.action === "GOTO" &&
      last.target === params.currentSongId &&
      play.target === params.currentSongId &&
      play.status === last.status &&
      !arraysEqual(params.nextOrder, params.roomOrder)
    ) {
      return null;
    }
    return play;
  }
}
