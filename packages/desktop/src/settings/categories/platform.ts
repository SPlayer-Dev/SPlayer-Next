import i18n from "@/i18n";
import { useAccountStore } from "@/stores/account";
import type { SettingCategory, SettingItem, SettingSection } from "@/types/settings-schema";
import { platformAdapters, type PlatformAdapter } from "@/services/platform";
import PlatformUnavailable from "@/components/layout/PlatformUnavailable.vue";
import PlatformAccount from "@/components/settings/custom/PlatformAccount.vue";
import IconLucideUserRoundCog from "~icons/lucide/user-round-cog";

/**
 * 将一个平台的可用登录方式、偏好和链接协议映射到通用设置控件
 * @param platform - 当前平台的声明与实例
 * @returns 只包含可用操作的设置分区
 */
const accountSection = (platform: PlatformAdapter): SettingSection => {
  const { id, instance, name, auth, checkIn, settings = [] } = platform;
  const items: SettingItem[] = [];
  if (auth) {
    const keywords: SettingItem["keywords"] = [];
    if (platform.has("auth.qrCreate")) keywords.push("settings.platformLogin.loginQr");
    for (const { label } of auth.qrMethods ?? []) keywords.push({ label });
    if (platform.has("auth.login")) keywords.push("settings.platformLogin.manualCookie");
    if (platform.has("auth.web")) keywords.push("login.autoFetch");
    items.push({
      key: id + "Account",
      labelKey: "settings.platformLogin.label",
      type: "custom",
      component: PlatformAccount,
      componentProps: { platform: id },
      fullWidth: true,
      descriptionKey: "settings.platformLogin.desc",
      keywords,
    });
  }
  const fields = new Map<string, SettingItem>();
  for (const field of settings) {
    const key = `platforms.${id}.${field.key}`;
    const item: SettingItem = {
      key,
      type: field.type,
      label: field.label,
      description: field.description,
      hideDescription: !field.description,
      binding: { store: "platform", platform: id, instance, path: field.key },
      defaultValue: field.default,
    };
    if (field.beta) item.tag = { text: "Beta" };
    if (field.type === "select") item.options = [...field.options];
    if (field.confirm) {
      item.confirm = {
        ...field.confirm,
        /** 开关仅在启用时确认，选项变更始终确认 */
        when: (next) => field.type === "select" || next === true,
      };
    }
    if (field.key === checkIn?.autoSetting) {
      item.visible = () => useAccountStore().canCheckIn(id);
      /** 仅在自动签到设置保存成功后触发 */
      item.action = (enabled) => {
        if (enabled === true) void useAccountStore().checkIn(id, true);
      };
    }
    fields.set(field.key, item);
    if (field.parent) {
      const parent = fields.get(field.parent);
      if (parent?.type !== "switch") throw new Error(`无效的平台设置父项: ${field.parent}`);
      (parent.children ??= []).push(item);
    } else {
      items.push(item);
    }
  }
  for (const scheme of platform.protocols ?? []) {
    items.push({
      key: "protocol." + id + "." + scheme,
      type: "switch",
      label: i18n.global.t("settings.platformProtocol.label", { scheme }),
      descriptionKey: "settings.platformProtocol.description",
      binding: { store: "protocol", platform: id, instance, path: scheme },
    });
  }
  return {
    id: id + "Platform-" + instance,
    labelKey: "settings.section.platform",
    params: { name },
    items,
  };
};

const sections = computed<SettingSection[]>(() => {
  const platforms = platformAdapters.value;
  const groups = platforms.map(accountSection).filter((section) => section.items.length > 0);
  if (platforms.length > 1) {
    groups.unshift({
      id: "onlinePlatform",
      items: [
        {
          key: "activeProviderId",
          type: "select",
          binding: { store: "settings", path: "activeProviderId" },
          options: platforms.map(({ id, name }) => ({ value: id, label: name })),
        },
      ],
    });
  }
  return groups;
});

const platformCategory: SettingCategory = {
  id: "platformConfig",
  icon: IconLucideUserRoundCog,
  /** 平台只提供公开能力时也可能没有可配置项 */
  get component() {
    return sections.value.length ? undefined : PlatformUnavailable;
  },
  /** 让设置页和设置搜索共享同一份最新声明 */
  get sections() {
    return sections.value;
  },
};

export default platformCategory;
