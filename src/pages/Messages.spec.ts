import { flushPromises, mount } from "@vue/test-utils";
import { createI18n } from "vue-i18n";
import { beforeEach, expect, it, vi } from "vitest";
import { reactive } from "vue";
import SInput from "@/components/ui/SInput.vue";
import Messages from "./Messages.vue";

const user = reactive({ isLoggedIn: true, profile: { userId: 101 } });
const sendText = vi.fn().mockResolvedValue(true);
vi.mock("@/stores/user", () => ({
  useUserStore: () => user,
}));
vi.mock("@/stores/together", () => ({ useTogetherStore: () => ({ isActive: false }) }));
vi.mock("@/stores/media", () => ({ useMediaStore: () => ({ track: null }) }));
vi.mock("@/apis/song/netease", () => ({ songsByIds: vi.fn() }));
vi.mock("@/utils/navigate", () => ({}));
vi.mock("@/composables/useToast", () => ({ toast: {} }));
vi.mock("@/core/player", () => ({}));
const dmState = reactive({
  selectedPeerId: "123",
  conversations: [] as Array<Record<string, unknown>>,
  selectedThread: null as null | {
    loading: boolean;
    more: boolean;
    items: Array<Record<string, unknown>>;
  },
  sending: false,
  loadConversations: vi.fn(),
  sendText,
});
vi.mock("@/stores/privateMessage", () => ({
  usePrivateMessageStore: () => dmState,
}));

beforeEach(() => {
  user.profile.userId = 101;
  dmState.selectedThread = null;
  sendText.mockClear();
});

/** 使用实际输入框验证回车和草稿行为 */
const mountMessages = () =>
  mount(Messages, {
    global: {
      components: { SInput },
      plugins: [
        createI18n({ legacy: false, locale: "zh-CN", missingWarn: false, fallbackWarn: false }),
      ],
      stubs: {
        SCard: { template: "<div><slot/></div>" },
        SButton: true,
        SAlert: true,
        SImg: true,
        SLoading: true,
        STag: true,
        IconLucideMail: true,
        IconLucideUsers: true,
        IconLucideRefreshCw: true,
        IconLucideX: true,
        IconLucideMusic: true,
      },
    },
  });

it("审查复现 · 输入法组词时的回车不能发送未完成的私信", async () => {
  const wrapper = mountMessages();
  try {
    const input = wrapper.get("input");
    await input.trigger("compositionstart");
    await input.setValue("一起听 ma");
    const enter = new KeyboardEvent("keydown", {
      key: "Enter",
      bubbles: true,
      cancelable: true,
      isComposing: true,
    });
    expect(enter.isComposing).toBe(true);
    input.element.dispatchEvent(enter);
    await flushPromises();
    expect(sendText).not.toHaveBeenCalled();
    expect(enter.defaultPrevented).toBe(false);
    await input.trigger("compositionend");
    await input.setValue("一起听吗");
    await input.trigger("keydown", { key: "Enter", keyCode: 229 });
    await input.trigger("keydown", { key: "Enter", repeat: true });
    expect(sendText).not.toHaveBeenCalled();
    await input.trigger("keydown", { key: "Enter" });
    await flushPromises();
    expect(sendText).toHaveBeenCalledExactlyOnceWith("123", "一起听吗");
    expect(input.element.value).toBe("");
  } finally {
    wrapper.unmount();
  }
});

it("发送失败时保留草稿，切换账号时清除", async () => {
  const wrapper = mountMessages();
  try {
    const input = wrapper.get("input");
    sendText.mockResolvedValueOnce(false);
    await input.setValue("尚未发出");
    await input.trigger("keydown", { key: "Enter" });
    await flushPromises();
    expect(input.element.value).toBe("尚未发出");
    user.profile.userId = 202;
    await flushPromises();
    expect(wrapper.get("input").element.value).toBe("");
  } finally {
    wrapper.unmount();
  }
});

it("分享歌曲卡片与接收消息使用有效主题令牌，避免暗色模式回落白底", () => {
  dmState.selectedThread = {
    loading: false,
    more: false,
    items: [
      {
        id: "m1",
        senderId: "999",
        time: 1700000000000,
        text: "听这首",
        card: {
          kind: "song",
          id: "12345",
          title: "晴天",
          subtitle: "周杰伦",
          cover: "https://example.com/a.jpg",
        },
      },
      {
        id: "m2",
        senderId: "999",
        time: 1700000001000,
        text: "",
        card: {
          kind: "together_invite",
          roomId: "room-1",
          inviterId: "999",
          title: "一起听",
          subtitle: "邀请你一起听歌",
        },
      },
    ],
  };
  const wrapper = mountMessages();
  try {
    expect(wrapper.html()).not.toContain("surface-container");
    const songCard = wrapper.get("button[type='button']");
    expect(songCard.classes()).toContain("bg-on-surface/6");
    expect(songCard.classes()).toContain("text-on-surface");
    expect(songCard.classes()).toContain("appearance-none");
  } finally {
    wrapper.unmount();
  }
});
