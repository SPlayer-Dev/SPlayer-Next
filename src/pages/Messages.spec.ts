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
vi.mock("@/stores/privateMessage", () => ({
  usePrivateMessageStore: () => ({
    selectedPeerId: "123",
    conversations: [],
    sending: false,
    loadConversations: vi.fn(),
    sendText,
  }),
}));

beforeEach(() => {
  user.profile.userId = 101;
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
