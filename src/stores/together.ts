/**
 * NCM 双人一起听（Listen Together）Pinia 状态管理
 *
 * 桥接 TogetherSessionController 与本地播放器、用户登录态、持久化恢复、音源守卫与 UI 弹窗
 */

import type { Track } from "@shared/types/player";
import type {
  TogetherEndReason,
  TogetherIneligibleReason,
  TogetherInvite,
  TogetherMember,
  TogetherQueueSummary,
  TogetherRoom,
  TogetherSavedRoom,
  TogetherState,
} from "@shared/types/together";
import {
  getTogetherTrackIneligibleReason,
  isTogetherEligibleTrack,
  isValidTogetherRoomId,
  isValidTogetherUserId,
  parseTogetherInvite,
  summarizeTogetherTracks,
} from "@shared/types/together";
import { neteaseTogetherApi, type TogetherInviteRefer } from "@/apis/together/netease";
import { songsByIds } from "@/apis/song/netease";
import {
  TogetherSessionController,
  type TogetherLocalSnapshot,
  type TogetherViewState,
} from "@/services/together/session";
import * as player from "@/core/player";
import * as playback from "@/services/playback";
import * as queue from "@/stores/queue";
import { useMediaStore } from "@/stores/media";
import { useStatusStore } from "@/stores/status";
import { useSettingsStore } from "@/stores/settings";
import type { TogetherAccessSummary } from "@/services/together/privileges";
import { useUserStore } from "@/stores/user";
import { toast } from "@/composables/useToast";
import { dialog } from "@/composables/useDialog";
import i18n from "@/i18n";

/** 同一类不兼容提示的最小间隔（毫秒），防止连续点击刷屏 */
const UNSUPPORTED_TOAST_COOLDOWN_MS = 1500;

export interface TogetherTrackFilterResult {
  /** 本次操作是否允许继续执行 */
  allowed: boolean;
  /** 过滤后允许同步的曲目列表 */
  tracks: Track[];
  /** 映射后的起始下标（仅播放列表时有意义） */
  startIndex?: number;
}

export const useTogetherStore = defineStore(
  "together",
  () => {
    const state = ref<TogetherState>("idle");
    const connected = ref(true);
    const realtime = ref(false);
    const access = shallowRef<TogetherAccessSummary>({
      state: "solo",
      unavailable: 0,
      trials: 0,
      revision: 0,
    });
    const roomId = ref("");
    const creatorId = ref("");
    const members = ref<TogetherMember[]>([]);
    const joining = ref(false);
    const resuming = ref(false);
    const hint = ref("");
    const lastReason = ref<TogetherEndReason | null>(null);
    const shareLink = ref("");
    const dialogOpen = ref(false);
    const existingRoom = ref<TogetherRoom | null>(null);
    const probing = ref(false);

    /** 持久化保存的活动房间，供下次启动自动恢复 */
    const savedRoom = ref<TogetherSavedRoom | null>(null);

    const isActive = computed(() => state.value === "active");
    const isBusy = computed(() => state.value === "starting" || state.value === "leaving");
    /** 连接中或进行中时限制队列仅同步受支持的 NCM 曲库歌曲 */
    const isSyncLocked = computed(() => state.value === "active" || state.value === "starting");
    /** 当前队列中可同步与不可同步曲目统计 */
    const queueSummary = computed<TogetherQueueSummary>(() =>
      summarizeTogetherTracks(queue.queue.value),
    );

    let controller: TogetherSessionController | null = null;
    let installed = false;
    let resumeAttempted = false;
    let probeVersion = 0;
    let switchingRoom = false;
    let lastNoticeKey = "";
    let lastNoticeAt = 0;

    const showThrottledWarning = (key: string, message: string): void => {
      const now = Date.now();
      if (key === lastNoticeKey && now - lastNoticeAt < UNSUPPORTED_TOAST_COOLDOWN_MS) return;
      lastNoticeKey = key;
      lastNoticeAt = now;
      toast.warning(message);
    };

    /** 判断一首歌能否加入共享队列，共同播放限制单独处理 */
    const isTrackAllowed = (track: Track | null | undefined): boolean => {
      if (!isSyncLocked.value) return true;
      return controller
        ? controller.isTrackAllowedInSession(track)
        : isTogetherEligibleTrack(track);
    };

    /** 仅在房间内限制双方不能共同播放的歌曲，不删除共享队列中的条目 */
    const canPlayTogether = (id: string): boolean =>
      !isSyncLocked.value || !controller || controller.privileges.canPlay(id);

    /** 读取试听范围，区间相对整曲且以毫秒计 */
    const trialWindow = (id: string) =>
      isSyncLocked.value && controller ? controller.privileges.trial(id) : null;

    /** 本地换单或点歌时按当前队列校验共同权限 */
    const prepareLocalPlayback = () => controller?.prepareLocalPlayback() ?? null;

    /** 预载与原生无缝切歌共用一次权限判断 */
    const preloadAccess = (id: string) => controller?.privileges.preloadAccess(id) ?? "full";

    /** 合并连续手动点击受限歌曲产生的提示 */
    const notifyRestricted = () =>
      showThrottledWarning("privilege", i18n.global.t("together.restricted"));

    /** 提示单首曲目不支持一起听 */
    const notifyIneligibleTrack = (reason: TogetherIneligibleReason): void => {
      const t = i18n.global.t;
      if (reason === "cloud") {
        showThrottledWarning("cloud", t("together.unsupported.cloudTrack"));
      } else if (reason === "non_ncm") {
        showThrottledWarning("non_ncm", t("together.unsupported.nonNcmTrack"));
      } else {
        showThrottledWarning("invalid", t("together.unsupported.invalidTrack"));
      }
    };

    /** 提示已自动跳过队列或列表中的不支持曲目 */
    const notifySkippedTracks = (summary: TogetherQueueSummary): void => {
      if (summary.ineligibleCount <= 0) return;
      const t = i18n.global.t;
      if (summary.cloudCount > 0 && summary.nonNcmCount > 0) {
        showThrottledWarning(
          `skip:mixed:${summary.ineligibleCount}`,
          t("together.unsupported.skippedMixed", {
            count: summary.ineligibleCount,
            cloud: summary.cloudCount,
            nonNcm: summary.nonNcmCount,
          }),
        );
      } else if (summary.cloudCount > 0) {
        showThrottledWarning(
          `skip:cloud:${summary.cloudCount}`,
          t("together.unsupported.skippedCloud", { count: summary.cloudCount }),
        );
      } else if (summary.nonNcmCount > 0) {
        showThrottledWarning(
          `skip:nonNcm:${summary.nonNcmCount}`,
          t("together.unsupported.skippedNonNcm", { count: summary.nonNcmCount }),
        );
      } else {
        showThrottledWarning(
          `skip:other:${summary.ineligibleCount}`,
          t("together.unsupported.skippedGeneric", { count: summary.ineligibleCount }),
        );
      }
    };

    /** 提示一起听进行中不支持私人 FM */
    const notifyPersonalFmUnsupported = (): void => {
      showThrottledWarning("fm", i18n.global.t("together.unsupported.personalFm"));
    };

    /**
     * 在一起听会话中过滤即将播放或入队的曲目列表
     * - 显式点击不支持曲目时拒绝切歌并提示原因，避免静默播别的歌
     * - 混合列表点播受支持曲目或播放全部时自动跳过云盘/非 NCM 曲目并提示跳过数量
     */
    const filterTracksForActiveSession = (
      items: readonly Track[],
      options: { startIndex?: number; action: "play" | "enqueue" },
    ): TogetherTrackFilterResult => {
      if (!isSyncLocked.value) {
        return { allowed: true, tracks: [...items], startIndex: options.startIndex };
      }

      const eligible: Track[] = [];
      let cloudCount = 0;
      let nonNcmCount = 0;
      for (const track of items) {
        if (isTrackAllowed(track)) {
          eligible.push(track);
        } else {
          const reason = getTogetherTrackIneligibleReason(track);
          if (reason === "cloud") cloudCount++;
          else if (reason === "non_ncm") nonNcmCount++;
        }
      }
      const summary: TogetherQueueSummary = {
        total: items.length,
        eligibleCount: eligible.length,
        ineligibleCount: items.length - eligible.length,
        cloudCount,
        nonNcmCount,
      };

      if (options.action === "play" && options.startIndex !== undefined) {
        const idx = Math.max(0, Math.min(options.startIndex, items.length - 1));
        const clicked = items[idx];
        if (clicked && !isTrackAllowed(clicked)) {
          notifyIneligibleTrack(getTogetherTrackIneligibleReason(clicked) ?? "non_ncm");
          return { allowed: false, tracks: [] };
        }
        if (eligible.length === 0) {
          notifyIneligibleTrack(cloudCount > 0 && nonNcmCount === 0 ? "cloud" : "non_ncm");
          return { allowed: false, tracks: [] };
        }
        const mappedIndex = clicked ? eligible.indexOf(clicked) : 0;
        if (summary.ineligibleCount > 0) notifySkippedTracks(summary);
        return {
          allowed: true,
          tracks: eligible,
          startIndex: mappedIndex >= 0 ? mappedIndex : 0,
        };
      }

      if (eligible.length === 0) {
        if (options.action === "play") {
          const t = i18n.global.t;
          if (cloudCount > 0 && nonNcmCount === 0) {
            showThrottledWarning("list:cloud", t("together.unsupported.cloudList"));
          } else {
            showThrottledWarning("list:non_ncm", t("together.unsupported.nonNcmList"));
          }
        } else {
          notifyIneligibleTrack(cloudCount > 0 && nonNcmCount === 0 ? "cloud" : "non_ncm");
        }
        return { allowed: false, tracks: [] };
      }

      if (summary.ineligibleCount > 0) notifySkippedTracks(summary);
      return { allowed: true, tracks: eligible, startIndex: options.startIndex };
    };

    /** 读取实时进度，仅播放变化监听器消费自然曲尾标记 */
    const readLocalSnapshot = (autoEnded = false): TogetherLocalSnapshot => {
      const status = useStatusStore();
      const media = useMediaStore();
      const track = media.track;
      const allowed = track
        ? controller
          ? controller.isTrackAllowedInSession(track)
          : isTogetherEligibleTrack(track)
        : false;
      const songId = allowed && track ? track.id : "";
      const ineligibleReason = track && !allowed ? getTogetherTrackIneligibleReason(track) : null;
      const playing = status.trackLoading
        ? player.shouldContinuePlayback()
        : status.state === "playing";
      return {
        songId,
        ineligibleReason,
        state: status.state,
        loading: status.trackLoading,
        playing,
        positionMs: Math.round(playback.getCurrentTime()),
        trialClip: player.isTrialSource(),
        durationMs: status.duration,
        seekRevision: player.seekRevision.value,
        autoEnded,
      };
    };

    const applyView = (view: TogetherViewState): void => {
      state.value = view.state;
      connected.value = view.connected;
      realtime.value = view.realtime;
      access.value = view.access;
      roomId.value = view.roomId;
      creatorId.value = view.creatorId;
      members.value = view.members;
      joining.value = view.joining;
      resuming.value = view.resuming;
      hint.value = view.hint;
      lastReason.value = view.lastReason;
      shareLink.value = view.shareLink;
      if (view.state === "active") existingRoom.value = null;
    };

    const notifyEnded = (reason: TogetherEndReason, serviceHint: string): void => {
      if (reason === "left") return;
      const t = i18n.global.t;
      if (serviceHint) {
        toast.warning(serviceHint);
        return;
      }
      const keyMap: Record<Exclude<TogetherEndReason, "left">, string> = {
        room_ended: "together.reason.roomEnded",
        signed_out: "together.reason.signedOut",
        connection_lost: "together.reason.connectionLost",
        not_joinable: "together.reason.notJoinable",
        empty_room: "together.reason.emptyRoom",
        rejected: "together.reason.rejected",
        failed: "together.reason.failed",
      };
      toast.warning(t(keyMap[reason]));
    };

    /** 切换到另一房间前确认是否退出当前房间 */
    const confirmRoomSwitch = (): Promise<boolean> =>
      dialog.confirm({
        title: i18n.global.t("together.switchTitle"),
        content: i18n.global.t("together.switchDesc"),
        confirmText: i18n.global.t("together.switchAction"),
        type: "warning",
      });

    /** 按需初始化当前播放器的会话控制器 */
    const ensureController = (): TogetherSessionController => {
      if (controller) return controller;
      const user = useUserStore();
      const status = useStatusStore();

      controller = new TogetherSessionController({
        api: neteaseTogetherApi,
        schedule: window.api?.apis?.scheduleTogether,
        player: {
          allowTrial: () => useSettingsStore().player.allowTrialPlay,
          getAccountId: () => (user.profile?.userId ? String(user.profile.userId) : null),
          getPlaybackSnapshot: readLocalSnapshot,
          getQueueSnapshot: () => ({
            fmMode: status.fmMode,
            tracks: queue.queue.value,
            originalTracks: queue.originalQueue.value?.map((e) => e.track) ?? null,
            playIndex: status.playIndex,
            repeatMode: status.repeatMode,
            shuffleMode: status.shuffleMode,
          }),
          resolveTracksByIds: (ids) => songsByIds(ids),
          applyQueue: (...args) => player.applyTogetherQueue(...args),
          applyTrack: (index, autoPlay, startPositionMs) =>
            player.applyTogetherTrack(index, autoPlay, startPositionMs),
          play: () => player.play(),
          pause: () => player.pause(),
          seek: (posMs) => player.seek(posMs),
        },
        hooks: {
          confirmRoomSwitch,
          onStateChange: applyView,
          onEnded: notifyEnded,
          onSavedRoomChange: (saved) => {
            savedRoom.value = saved;
          },
          onSkippedTracks: notifySkippedTracks,
          onIneligibleTrack: notifyIneligibleTrack,
        },
      });
      return controller;
    };

    const canCreate = computed(() => {
      const user = useUserStore();
      if (state.value !== "idle" || !user.isLoggedIn || useStatusStore().fmMode) return false;
      return queueSummary.value.eligibleCount > 0;
    });

    /** 探测服务端是否存在当前账号尚未退出的房间（如手机端或其它桌面端开启的房间） */
    const probeExistingRoom = async (): Promise<TogetherRoom | null> => {
      const user = useUserStore();
      const version = ++probeVersion;
      if (state.value !== "idle" || !user.isLoggedIn) {
        existingRoom.value = null;
        probing.value = false;
        return null;
      }
      probing.value = true;
      try {
        const res = await neteaseTogetherApi.getStatus();
        if (version !== probeVersion || state.value !== "idle") return null;
        if (res.outcome === "acknowledged" && res.inRoom && res.room) {
          existingRoom.value = res.room;
          return res.room;
        }
        existingRoom.value = null;
        return null;
      } finally {
        if (version === probeVersion) probing.value = false;
      }
    };

    /** 直接接入探测到的服务端现有房间，不中断原房间 */
    const resumeExistingRoom = async (): Promise<boolean> => {
      const user = useUserStore();
      const target = existingRoom.value;
      const uid = user.profile?.userId ? String(user.profile.userId) : "";
      if (!target || !uid || state.value !== "idle") return false;
      const ctrl = ensureController();
      const ok = await ctrl.resume({
        roomId: target.id,
        accountId: uid,
        joining: Boolean(target.creatorId && target.creatorId !== uid),
      });
      if (ok) {
        existingRoom.value = null;
        toast.success(i18n.global.t("together.resumed"));
      }
      return ok;
    };

    /** 创建一起听房间 */
    const createRoom = async (): Promise<boolean> => {
      if (!canCreate.value) return false;
      const ctrl = ensureController();
      const ok = await ctrl.create();
      if (ok && shareLink.value) {
        try {
          await navigator.clipboard.writeText(shareLink.value);
          toast.success(i18n.global.t("together.createdAndCopied"));
        } catch {
          toast.success(i18n.global.t("together.created"));
        }
      }
      return ok;
    };

    /** 主动退出和切换房间共用同一套退出确认 */
    const leaveCurrentRoom = async (): Promise<boolean> => {
      const current = roomId.value;
      const left = await ensureController().leave();
      if (!left && isActive.value && roomId.value === current) {
        toast.warning(i18n.global.t("together.leaveFailed"));
      }
      return left;
    };

    /** 通过已解析的邀请加入房间，来源由入口指定，不读取链接中的 refer */
    const joinInvite = async (
      invite: TogetherInvite,
      refer?: TogetherInviteRefer,
    ): Promise<boolean> => {
      const user = useUserStore();
      if (!user.isLoggedIn) {
        toast.warning(i18n.global.t("together.loginRequired"));
        return false;
      }
      if (isActive.value && roomId.value === invite.roomId) {
        dialogOpen.value = true;
        return true;
      }
      if (isBusy.value || switchingRoom) return false;
      const uid = String(user.profile?.userId ?? "");
      if (
        !isValidTogetherUserId(uid) ||
        !isValidTogetherRoomId(invite.roomId) ||
        !isValidTogetherUserId(invite.inviterId)
      ) {
        toast.warning(i18n.global.t("together.invalidLink"));
        return false;
      }
      if (uid === invite.inviterId) {
        toast.warning(i18n.global.t("together.cannotJoinSelf"));
        return false;
      }
      const ctrl = ensureController();
      if (isActive.value) {
        const currentRoom = roomId.value;
        const stillInRoom = () =>
          isActive.value && roomId.value === currentRoom && String(user.profile?.userId) === uid;
        switchingRoom = true;
        try {
          const checked = await neteaseTogetherApi.checkRoom(invite.roomId);
          if (!stillInRoom()) return false;
          if (checked.outcome !== "acknowledged" || !checked.joinable) {
            toast.warning(
              checked.hint ||
                i18n.global.t(
                  checked.outcome === "unknown"
                    ? "together.reason.failed"
                    : "together.reason.notJoinable",
                ),
            );
            return false;
          }
          if (!(await confirmRoomSwitch()) || !stillInRoom()) return false;
          if (!(await leaveCurrentRoom())) return false;
          if (String(user.profile?.userId) !== uid) return false;
        } finally {
          switchingRoom = false;
        }
      }
      const ok = await ctrl.join(invite, refer);
      if (ok) {
        toast.success(i18n.global.t("together.joined"));
      }
      return ok;
    };

    /** 从粘贴的分享链接或官方分享文案加入房间 */
    const joinFromText = async (text: string): Promise<boolean> => {
      const invite = parseTogetherInvite(text);
      if (!invite) {
        toast.warning(i18n.global.t("together.invalidLink"));
        return false;
      }
      return joinInvite(invite, "third_party_invite");
    };

    /** 退出当前一起听房间 */
    const leaveRoom = async (): Promise<void> => {
      if (await leaveCurrentRoom()) toast.info(i18n.global.t("together.left"));
    };

    /** 清除本机的自动恢复记录，保留其他已接入客户端的房间 */
    const detachRoom = async (): Promise<void> => {
      if (!(await ensureController().detach())) return;
      toast.info(i18n.global.t("together.detached"));
      void probeExistingRoom();
    };

    /** 复制当前房间邀请链接 */
    const copyShareLink = async (): Promise<boolean> => {
      if (!shareLink.value) return false;
      try {
        await navigator.clipboard.writeText(shareLink.value);
        toast.success(i18n.global.t("together.linkCopied"));
        return true;
      } catch {
        return false;
      }
    };

    /** 安装全局监听器与启动自动恢复（仅执行一次） */
    const install = (): void => {
      if (installed) return;
      installed = true;
      const ctrl = ensureController();
      const user = useUserStore();
      const status = useStatusStore();
      const media = useMediaStore();
      const settings = useSettingsStore();
      watch(
        () => settings.player.allowTrialPlay,
        () => {
          if (isActive.value) void ctrl.refreshPrivileges();
        },
      );

      watch(
        [
          () => media.track?.source,
          () => media.track?.id,
          () => media.track?.cloud,
          () => status.state,
          () => status.trackLoading,
          () => player.seekRevision.value,
        ],
        () => {
          ctrl.onPlaybackChanged(readLocalSnapshot(player.consumeAutoTrackEnd()));
        },
      );

      watch(
        [() => queue.queueEntries.value, () => status.repeatMode, () => status.shuffleMode],
        () => {
          ctrl.onQueueChanged();
        },
      );

      watch(
        () => user.profile?.userId ?? null,
        (uid) => {
          probeVersion++;
          probing.value = false;
          existingRoom.value = null;
          const id = uid ? String(uid) : null;
          ctrl.onAccountChanged(id);
          if (id && !resumeAttempted && savedRoom.value && savedRoom.value.accountId === id) {
            resumeAttempted = true;
            void ctrl.resume(savedRoom.value);
          }
        },
        { immediate: true, flush: "sync" },
      );

      const reconnect = () => ctrl.onNetworkAvailable();
      window.addEventListener("online", reconnect);
      window.addEventListener("beforeunload", () => {
        window.removeEventListener("online", reconnect);
        ctrl.close();
      });
    };

    return {
      state,
      connected,
      realtime,
      access,
      canPlayTogether,
      trialWindow,
      prepareLocalPlayback,
      preloadAccess,
      notifyRestricted,
      roomId,
      creatorId,
      members,
      joining,
      resuming,
      hint,
      lastReason,
      shareLink,
      dialogOpen,
      existingRoom,
      probing,
      savedRoom,
      isActive,
      isBusy,
      isSyncLocked,
      queueSummary,
      canCreate,
      isTrackAllowed,
      notifyIneligibleTrack,
      notifySkippedTracks,
      notifyPersonalFmUnsupported,
      filterTracksForActiveSession,
      probeExistingRoom,
      resumeExistingRoom,
      createRoom,
      joinInvite,
      joinFromText,
      leaveRoom,
      detachRoom,
      copyShareLink,
      install,
    };
  },
  {
    persist: {
      storage: localStorage,
      pick: ["savedRoom"],
    },
  },
);
