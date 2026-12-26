/** 一起听的共同可播范围按成员组合隔离，保留原始队列和展示顺序 */
import type { TogetherApi } from "@/apis/together/netease";
import { TOGETHER_SONGS_MAX, type TogetherPrivilege } from "@shared/types/together";

export interface TogetherAccessSummary {
  state: "solo" | "checking" | "ready" | "unknown";
  unavailable: number;
  trials: number;
  revision: number;
}

const REFRESH_MS = 30_000;
const RETRY_MS = 8_000;

/** 单房间内的权限快照，查询失败时保留上一份明确的限制 */
export class TogetherPrivileges {
  private entries = new Map<string, TogetherPrivilege>();
  private member = "";
  private request = 0;
  private version = 0;
  private key = "";
  private expires = 0;
  private pending: Promise<void> | null = null;
  private state: TogetherAccessSummary["state"] = "solo";

  /** 将时间源和试听开关留给播放器适配器 */
  constructor(
    private readonly api: Pick<TogetherApi, "getPrivileges">,
    private readonly now: () => number,
    private readonly allowTrial: () => boolean,
  ) {}

  /** 退房或更换成员时作废所有旧结果 */
  public reset(): void {
    this.request++;
    this.version++;
    this.entries.clear();
    this.state = "solo";
    this.member = "";
    this.pending = null;
    this.key = "";
    this.expires = 0;
  }

  /** 标记下次读取需要刷新，避免房间通知沿用旧的授权状态 */
  public invalidate(): void {
    this.expires = 0;
    this.key = "";
  }

  /** 公开计数与变更版本，用于房间提示和预载作废 */
  public summary(): TogetherAccessSummary {
    let unavailable = 0;
    let trials = 0;
    for (const entry of this.entries.values()) {
      if (entry.access === "blocked") unavailable++;
      if (entry.access === "trial") trials++;
    }
    return { state: this.state, unavailable, trials, revision: this.version };
  }

  /** 复用同一批在途校验，成员或歌单变化后拒绝迟到的旧响应 */
  public refresh(me: string, peer: string, songs: readonly string[]): Promise<void> | null {
    if (!peer || peer === me || !songs.length || !this.api.getPrivileges) {
      if (this.member) this.reset();
      return null;
    }
    if (this.member !== peer) {
      this.reset();
      this.member = peer;
    }
    const ids = [...new Set(songs)].slice(0, TOGETHER_SONGS_MAX);
    const key = ids.join(",");
    if (this.key === key && this.pending) return this.pending;
    if (this.key === key && this.now() < this.expires) return null;
    this.key = key;
    const token = ++this.request;
    this.state = "checking";
    const query = this.api.getPrivileges(peer, ids, me);
    this.pending = query
      .catch(() => null)
      .then((result) => {
        if (token !== this.request) return;
        const received = result?.outcome === "acknowledged" ? result.privileges : undefined;
        const map = new Map(received?.map((item) => [item.songId, item]));
        const complete = ids.every((id) => map.has(id));
        const next = new Map<string, TogetherPrivilege>();
        for (const id of ids) {
          const entry = map.get(id) ?? this.entries.get(id);
          if (entry) next.set(id, entry);
        }
        this.entries = next;
        this.version++;
        this.expires = this.now() + (complete ? REFRESH_MS : RETRY_MS);
        this.state = complete ? "ready" : "unknown";
        this.pending = null;
      });
    return this.pending;
  }

  /** 本地音源仍由播放器独立校验，未知结果不扩展任何本机权限 */
  public canPlay(id: string): boolean {
    const entry = this.entries.get(id);
    if (entry?.access === "blocked") return false;
    if (entry?.access === "trial") return !entry.localTrial || this.allowTrial();
    return true;
  }

  /** 有效试听段，供片段和整曲两种时间轴换算 */
  public trial(id: string): Extract<TogetherPrivilege, { access: "trial" }> | null {
    const entry = this.entries.get(id);
    return entry?.access === "trial" && this.canPlay(id) ? entry : null;
  }

  /** 未核实或过期的记录不用于预载，普通点播仍需经过平台鉴权 */
  public preloadAccess(id: string): "full" | "trial" | "blocked" | "unknown" {
    if (this.state === "solo") return "full";
    if (this.pending || this.now() >= this.expires || this.state !== "ready") return "unknown";
    if (!this.canPlay(id)) return "blocked";
    return this.entries.get(id)?.access ?? "unknown";
  }

  /** 从目标曲开始按共享顺序至多走一圈，全部受限时不递归跳歌 */
  public select(order: readonly string[], target: string, direction: 1 | -1 = 1): string | null {
    const start = order.indexOf(target);
    if (start < 0) return null;
    for (let i = 0; i < order.length; i++) {
      const id = order[(start + i * direction + order.length) % order.length];
      if (this.canPlay(id)) return id;
    }
    return null;
  }

  /** 报给房间的是整曲坐标，只有真正播放片段时才需要加试听起点 */
  public toRoom(id: string, localMs: number, clip: boolean): number {
    const trial = this.trial(id);
    if (!trial) return localMs;
    const position = clip ? localMs + trial.startMs : localMs;
    return Math.max(trial.startMs, Math.min(trial.endMs, position));
  }

  /** 将服务端整曲坐标限制到双方可听窗口，再换算为本机音源的坐标 */
  public toLocal(id: string, roomMs: number, clip: boolean): number {
    const trial = this.trial(id);
    if (!trial) return roomMs;
    const position = Math.max(trial.startMs, Math.min(trial.endMs - 1, roomMs));
    return clip ? position - trial.startMs : position;
  }
}
