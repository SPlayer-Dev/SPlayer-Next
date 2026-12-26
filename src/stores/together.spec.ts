import { beforeEach, describe, expect, it, vi } from "vitest";
import { ref } from "vue";
import { createPinia, setActivePinia } from "pinia";
import type { Track } from "@shared/types/player";

const mocks = vi.hoisted(() => ({
  confirm: vi.fn(),
  toastWarning: vi.fn(),
  toastSuccess: vi.fn(),
  toastInfo: vi.fn(),
  isLoggedIn: true,
  fmMode: false,
  playingTrack: null as Track | null,
}));

const mockedQueue = ref<Track[]>([]);
const mockedQueueEntries = ref<Array<{ track: Track }>>([]);
const mockedOriginalQueue = ref<Array<{ track: Track }> | null>(null);

vi.mock("@/stores/queue", () => ({
  get queue() {
    return mockedQueue;
  },
  get queueEntries() {
    return mockedQueueEntries;
  },
  get originalQueue() {
    return mockedOriginalQueue;
  },
}));

vi.mock("@/stores/user", () => ({
  useUserStore: () => ({
    get isLoggedIn() {
      return mocks.isLoggedIn;
    },
    profile: { userId: 10001 },
  }),
}));

vi.mock("@/stores/status", () => ({
  useStatusStore: () => ({
    state: "playing",
    fmMode: mocks.fmMode,
    trackLoading: false,
    duration: 240_000,
    playIndex: 0,
    repeatMode: "list",
    shuffleMode: "off",
  }),
}));

vi.mock("@/stores/media", () => ({
  useMediaStore: () => ({
    track: mocks.playingTrack,
  }),
}));

vi.mock("@/core/player", () => ({
  isTrialSource: () => false,
  shouldContinuePlayback: () => true,
  seekRevision: { value: 0 },
  consumeAutoTrackEnd: () => false,
  applyTogetherQueue: vi.fn(),
  applyTogetherTrack: vi.fn(),
  play: vi.fn(),
  pause: vi.fn(),
  seek: vi.fn(),
}));

vi.mock("@/services/playback", () => ({
  getCurrentTime: () => 0,
}));

vi.mock("@/apis/together/netease", () => ({
  neteaseTogetherApi: {
    getStatus: vi.fn(),
  },
}));

vi.mock("@/apis/song/netease", () => ({
  songsByIds: vi.fn(async () => []),
}));

vi.mock("@/utils/navigate", () => ({ navigateToAlbum: vi.fn(), navigateToPlaylist: vi.fn() }));

vi.mock("@/composables/useDialog", () => ({ dialog: { confirm: mocks.confirm } }));

vi.mock("@/composables/useToast", () => ({
  toast: {
    warning: mocks.toastWarning,
    success: mocks.toastSuccess,
    info: mocks.toastInfo,
  },
}));

vi.mock("@/i18n", () => ({
  default: {
    global: {
      t: (key: string, params?: Record<string, unknown>) =>
        params ? `${key}:${JSON.stringify(params)}` : key,
    },
  },
}));

import { useTogetherStore } from "./together";

const makeTrack = (
  id: string,
  source: Track["source"] = "netease",
  extra: Partial<Track> = {},
): Track => ({
  id,
  source,
  title: `Song ${id}`,
  artists: [],
  duration: 200_000,
  ...extra,
});

describe("useTogetherStore 多音源与云盘守卫", () => {
  beforeEach(() => {
    setActivePinia(createPinia());
    mockedQueue.value = [];
    mockedQueueEntries.value = [];
    mockedOriginalQueue.value = null;
    mocks.isLoggedIn = true;
    mocks.toastWarning.mockReset();
    mocks.toastSuccess.mockReset();
    mocks.toastInfo.mockReset();
  });

  it("canCreate 与 queueSummary 准确统计云盘与非 NCM 曲目", () => {
    const store = useTogetherStore();

    // 仅云盘歌曲不可创建
    mockedQueue.value = [makeTrack("9001", "netease", { cloud: true })];
    expect(store.canCreate).toBe(false);
    expect(store.queueSummary).toEqual({
      total: 1,
      eligibleCount: 0,
      ineligibleCount: 1,
      cloudCount: 1,
      nonNcmCount: 0,
    });

    // 仅非 NCM 音源不可创建
    mockedQueue.value = [
      makeTrack("1", "qqmusic"),
      makeTrack("2", "kugou"),
      makeTrack("local:/a.flac", "local"),
    ];
    expect(store.canCreate).toBe(false);
    expect(store.queueSummary.nonNcmCount).toBe(3);

    // 混合队列可创建并统计待跳过曲目数
    mockedQueue.value = [
      makeTrack("9001", "netease", { cloud: true }),
      makeTrack("101", "netease"),
      makeTrack("202", "qqmusic"),
    ];
    expect(store.canCreate).toBe(true);
    expect(store.queueSummary).toEqual({
      total: 3,
      eligibleCount: 1,
      ineligibleCount: 2,
      cloudCount: 1,
      nonNcmCount: 1,
    });
  });

  it("未开启一起听时不过滤任何音源曲目", () => {
    const store = useTogetherStore();
    const list = [
      makeTrack("9001", "netease", { cloud: true }),
      makeTrack("1", "qqmusic"),
      makeTrack("local:/a.flac", "local"),
    ];

    const res = store.filterTracksForActiveSession(list, { startIndex: 0, action: "play" });
    expect(res).toEqual({ allowed: true, tracks: list, startIndex: 0 });
    expect(mocks.toastWarning).not.toHaveBeenCalled();
  });

  it("一起听进行中显式点击云盘或非 NCM 曲目时拒绝切歌并提示具体原因", () => {
    const store = useTogetherStore();
    store.state = "active";

    const cloud = makeTrack("9001", "netease", { cloud: true });
    const ncm = makeTrack("101", "netease");
    const qq = makeTrack("202", "qqmusic");

    const resCloud = store.filterTracksForActiveSession([cloud, ncm], {
      startIndex: 0,
      action: "play",
    });
    expect(resCloud).toEqual({ allowed: false, tracks: [] });
    expect(mocks.toastWarning).toHaveBeenCalledWith("together.unsupported.cloudTrack");

    const resQq = store.filterTracksForActiveSession([qq, ncm], {
      startIndex: 0,
      action: "play",
    });
    expect(resQq).toEqual({ allowed: false, tracks: [] });
    expect(mocks.toastWarning).toHaveBeenCalledWith("together.unsupported.nonNcmTrack");
  });

  it("一起听进行中在混合列表点击合法 NCM 歌曲时自动剔除云盘与异源并正确映射起始下标", () => {
    const store = useTogetherStore();
    store.state = "active";

    const cloud = makeTrack("9001", "netease", { cloud: true });
    const qq = makeTrack("202", "qqmusic");
    const ncm1 = makeTrack("101", "netease");
    const ncm2 = makeTrack("102", "netease");

    const res = store.filterTracksForActiveSession([cloud, qq, ncm1, ncm2], {
      startIndex: 2,
      action: "play",
    });
    expect(res.allowed).toBe(true);
    expect(res.tracks).toEqual([ncm1, ncm2]);
    expect(res.startIndex).toBe(0);
    expect(mocks.toastWarning).toHaveBeenCalledWith(
      'together.unsupported.skippedMixed:{"count":2,"cloud":1,"nonNcm":1}',
    );
  });

  it("一起听进行中播放全部全云盘/全异源列表时阻止替换队列并提示", () => {
    const store = useTogetherStore();
    store.state = "active";

    const resCloud = store.filterTracksForActiveSession(
      [makeTrack("9001", "netease", { cloud: true })],
      { action: "play" },
    );
    expect(resCloud).toEqual({ allowed: false, tracks: [] });
    expect(mocks.toastWarning).toHaveBeenCalledWith("together.unsupported.cloudList");

    const resQq = store.filterTracksForActiveSession([makeTrack("202", "qqmusic")], {
      action: "play",
    });
    expect(resQq).toEqual({ allowed: false, tracks: [] });
    expect(mocks.toastWarning).toHaveBeenCalledWith("together.unsupported.nonNcmList");
  });

  it("一起听进行中批量加入队列时自动跳过云盘与异源，全不支持时阻止入队", () => {
    const store = useTogetherStore();
    store.state = "active";

    const ncm = makeTrack("101", "netease");
    const cloud = makeTrack("9001", "netease", { cloud: true });
    const resMixed = store.filterTracksForActiveSession([cloud, ncm], { action: "enqueue" });
    expect(resMixed.allowed).toBe(true);
    expect(resMixed.tracks).toEqual([ncm]);
    expect(mocks.toastWarning).toHaveBeenCalledWith(
      'together.unsupported.skippedCloud:{"count":1}',
    );

    const resNone = store.filterTracksForActiveSession([makeTrack("local:/a.flac", "local")], {
      action: "enqueue",
    });
    expect(resNone).toEqual({ allowed: false, tracks: [] });
    expect(mocks.toastWarning).toHaveBeenCalledWith("together.unsupported.nonNcmTrack");
  });
});

describe("房间入口", () => {
  const ack = { outcome: "acknowledged", error: "none" } as const;
  const invite = { roomId: "existing", inviterId: "20002" };
  const endRoom = vi.fn(async () => ack);
  const reportPlay = vi.fn(
    async (_payload: import("@/apis/together/netease").TogetherPlayPayload) => ack,
  );

  beforeEach(async () => {
    setActivePinia(createPinia());
    endRoom.mockClear();
    reportPlay.mockClear();
    mocks.confirm.mockReset();
    mockedQueue.value = [makeTrack("10")];
    mocks.isLoggedIn = true;
    mocks.playingTrack = mockedQueue.value[0];
    const { neteaseTogetherApi: api } = await import("@/apis/together/netease");
    const player = await import("@/core/player");
    const original = { ...api };
    vi.stubGlobal("navigator", { clipboard: { writeText: vi.fn() } });
    vi.mocked(player.applyTogetherQueue).mockImplementation(async (items, index) => {
      mocks.fmMode = false;
      mocks.playingTrack = items[index];
      return { ok: true, keptActive: false };
    });
    vi.mocked(player.applyTogetherTrack).mockImplementation(async (index) => {
      mocks.fmMode = false;
      mocks.playingTrack = mockedQueue.value[index];
      return true;
    });
    Object.assign(api, {
      getStatus: async () => ({ ...ack, inRoom: false }),
      createRoom: vi.fn(async () => ({
        ...ack,
        room: { id: invite.roomId, creatorId: "10001", members: [] },
      })),
      reportReplaceQueue: async () => ack,
      reportPlay,
      checkRoom: vi
        .fn()
        .mockResolvedValueOnce({ ...ack, joinable: true })
        .mockResolvedValue({ ...ack, joinable: false }),
      acceptInvitation: async (roomId: string) => ({
        ...ack,
        room: { id: roomId, creatorId: invite.inviterId, members: [] },
      }),
      getPlaylist: async () => ({
        ...ack,
        playlist: {
          display: ["10"],
          random: [],
          displayChanged: true,
          randomChanged: false,
          mode: "ORDER_LOOP",
          versions: [],
          replace: false,
        },
      }),
      sendSyncNotice: async () => ack,
      sendHeartbeat: async () => ({ ...ack, heartbeatAccepted: true }),
      endRoom,
    });
    return async () => {
      const store = useTogetherStore();
      if (store.isActive) await store.leaveRoom();
      mocks.fmMode = false;
      mocks.playingTrack = null;
      vi.mocked(player.applyTogetherQueue).mockReset();
      vi.mocked(player.applyTogetherTrack).mockReset();
      vi.unstubAllGlobals();
      for (const key of Object.keys(api)) if (!(key in original)) Reflect.deleteProperty(api, key);
      Object.assign(api, original);
    };
  });

  it("好友开房后仅断开本机，再从服务端接回时沿用房主邀请链接且不结束或重入", async () => {
    const { neteaseTogetherApi: api } = await import("@/apis/together/netease");
    const accept = vi.spyOn(api, "acceptInvitation");
    const store = useTogetherStore();
    expect(await store.joinInvite(invite)).toBe(true);
    const room = { id: invite.roomId, creatorId: invite.inviterId, members: [] };
    vi.spyOn(api, "getStatus").mockResolvedValue({ ...ack, inRoom: true, room });
    expect(new URL(store.shareLink).searchParams.get("inviterId")).toBe(invite.inviterId);
    await store.detachRoom();
    expect(store.savedRoom).toBeNull();
    expect(store.existingRoom?.id).toBe(invite.roomId);
    expect(await store.resumeExistingRoom()).toBe(true);
    expect(new URL(store.shareLink).searchParams.get("inviterId")).toBe(invite.inviterId);
    expect(accept).toHaveBeenCalledTimes(1);
    expect(endRoom).not.toHaveBeenCalled();
    expect(reportPlay).not.toHaveBeenCalled();
  });

  it("私信卡片默认以 inbox_invite 接受邀请", async () => {
    const { neteaseTogetherApi: api } = await import("@/apis/together/netease");
    const accept = vi.spyOn(api, "acceptInvitation");
    expect(await useTogetherStore().joinInvite(invite)).toBe(true);
    expect(accept).toHaveBeenCalledExactlyOnceWith(invite.roomId, invite.inviterId, "inbox_invite");
  });

  it.each(["粘贴", "协议唤起"])("%s 始终以 third_party_invite 接受外部邀请", async (entry) => {
    const { neteaseTogetherApi: api } = await import("@/apis/together/netease");
    const accept = vi.spyOn(api, "acceptInvitation");
    const url =
      "https://st.music.163.com/listen-together/share/?songId=10&roomId=existing&inviterId=20002&refer=inbox_invite";
    if (entry === "粘贴") {
      expect(await useTogetherStore().joinFromText(url)).toBe(true);
    } else {
      const { handleOrpheus } = await import("@/services/orpheus");
      await handleOrpheus("orpheus://open?url1=" + encodeURIComponent(url));
      expect(useTogetherStore().isActive).toBe(true);
    }
    expect(accept).toHaveBeenCalledExactlyOnceWith(
      invite.roomId,
      invite.inviterId,
      "third_party_invite",
    );
  });

  it("审查复现 · 已经在同一房间时再次打开邀请卡片，不应请求结束当前房间", async () => {
    const store = useTogetherStore();
    expect(await store.joinInvite(invite)).toBe(true);
    expect(store.isActive).toBe(true);
    expect(await store.joinInvite(invite)).toBe(true);
    expect(store.dialogOpen).toBe(true);
    expect(mocks.confirm).not.toHaveBeenCalled();
    expect(endRoom).not.toHaveBeenCalled();
    expect(store.isActive).toBe(true);
  });

  it("审查复现 · 正在播放私人 FM 时禁止使用旧队列建房", async () => {
    mocks.fmMode = true;
    mocks.playingTrack = makeTrack("99");
    const store = useTogetherStore();
    const { neteaseTogetherApi: api } = await import("@/apis/together/netease");
    expect(store.canCreate).toBe(false);
    expect(await store.createRoom()).toBe(false);
    expect(api.createRoom).not.toHaveBeenCalled();
    expect(reportPlay).not.toHaveBeenCalled();
    expect(mocks.fmMode).toBe(true);
    expect(mocks.playingTrack.id).toBe("99");
  });

  it("私人 FM 加入房间时，即使原队列相同也要切回房间歌曲", async () => {
    mocks.fmMode = true;
    mocks.playingTrack = makeTrack("99");
    const store = useTogetherStore();
    expect(await store.joinInvite(invite)).toBe(true);
    expect(mocks.fmMode).toBe(false);
    expect(mocks.playingTrack.id).toBe("10");
  });

  it("跨房邀请失效或取消确认时保留原房间，确认后再切换", async () => {
    const store = useTogetherStore();
    const { neteaseTogetherApi: api } = await import("@/apis/together/netease");
    const other = { ...invite, roomId: "other_room" };
    expect(await store.joinInvite(invite)).toBe(true);
    expect(await store.joinInvite(other)).toBe(false);
    expect(mocks.confirm).not.toHaveBeenCalled();
    expect(endRoom).not.toHaveBeenCalled();
    vi.mocked(api.checkRoom).mockResolvedValue({ ...ack, joinable: true });
    mocks.confirm.mockResolvedValueOnce(false).mockResolvedValueOnce(true);
    expect(await store.joinInvite(other)).toBe(false);
    expect(store.roomId).toBe(invite.roomId);
    expect(endRoom).not.toHaveBeenCalled();
    expect(await store.joinInvite(other)).toBe(true);
    expect(endRoom).toHaveBeenCalledExactlyOnceWith(invite.roomId);
    expect(store.roomId).toBe(other.roomId);
  });

  it("发布验收 · 服务端拒绝退出且账号仍在房间时不能显示退出成功", async () => {
    const store = useTogetherStore();
    const { neteaseTogetherApi: api } = await import("@/apis/together/netease");
    expect(await store.joinInvite(invite)).toBe(true);
    api.getStatus = async () => ({
      ...ack,
      inRoom: true,
      room: { id: invite.roomId, creatorId: invite.inviterId, members: [] },
    });
    vi.mocked(api.endRoom).mockResolvedValueOnce({
      outcome: "rejected",
      error: "provider_rejected",
    });
    await store.leaveRoom();
    expect(endRoom).toHaveBeenCalledExactlyOnceWith(invite.roomId);
    expect(mocks.toastInfo).not.toHaveBeenCalledWith("together.left");
    expect(store.isActive).toBe(true);
    expect(store.savedRoom?.roomId).toBe(invite.roomId);
    expect(mocks.toastWarning).toHaveBeenCalledWith("together.leaveFailed");
  });

  it("发布验收 · 退出原房间失败时不能继续接受新邀请", async () => {
    const store = useTogetherStore();
    const { neteaseTogetherApi: api } = await import("@/apis/together/netease");
    expect(await store.joinInvite(invite)).toBe(true);
    api.getStatus = async () => ({
      ...ack,
      inRoom: true,
      room: { id: invite.roomId, creatorId: invite.inviterId, members: [] },
    });
    const accept = vi.spyOn(api, "acceptInvitation");
    vi.mocked(api.endRoom).mockResolvedValueOnce({
      outcome: "rejected",
      error: "provider_rejected",
    });
    vi.mocked(api.checkRoom).mockResolvedValue({ ...ack, joinable: true });
    mocks.confirm.mockResolvedValueOnce(true);
    const switched = await store.joinInvite({ ...invite, roomId: "other_room" });
    expect(endRoom).toHaveBeenCalledExactlyOnceWith(invite.roomId);
    expect(accept).not.toHaveBeenCalled();
    expect(switched).toBe(false);
    expect(store.roomId).toBe(invite.roomId);
    expect(store.isActive).toBe(true);
  });

  it("其他设备已有房间，取消新建时不结束原房间", async () => {
    const store = useTogetherStore();
    const { neteaseTogetherApi: api } = await import("@/apis/together/netease");
    api.getStatus = async () => ({
      ...ack,
      inRoom: true,
      room: { id: "another_room", members: [] },
    });
    mocks.confirm.mockResolvedValueOnce(false);
    expect(await store.createRoom()).toBe(false);
    expect(mocks.confirm).toHaveBeenCalledOnce();
    expect(endRoom).not.toHaveBeenCalled();
    expect(api.createRoom).not.toHaveBeenCalled();
  });
});
