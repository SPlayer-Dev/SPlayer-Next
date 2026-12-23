import { useAccountStore } from "@/stores/account";
import type { SettingCategory, SettingItem, SettingSection } from "@/types/settings-schema";
import { platformAdapters, type PlatformAdapter } from "@/services/platform";
import PlatformUnavailable from "@/components/layout/PlatformUnavailable.vue";
import PlatformAccount from "@/components/settings/custom/PlatformAccount.vue";
import IconLucideUserRoundCog from "~icons/lucide/user-round-cog";

/** 按适配器提供的登录、签到和专属设置生成账号分区 */
const accountSection = ({
  id,
  name,
  auth,
  checkIn,
  settings = [],
}: PlatformAdapter): SettingSection => {
  const keywords: SettingItem["keywords"] = [];
  if (auth.qrLogin || auth.qrLoginOptions?.length) keywords.push("settings.platformLogin.loginQr");
  if (auth.setCookie) keywords.push("settings.platformLogin.manualCookie");
  if (auth.openWebLogin) keywords.push("login.autoFetch");
  for (const { label } of auth.qrLoginOptions ?? []) keywords.push({ label });

  const items: SettingItem[] = [
    {
      key: `${id}Account`,
      labelKey: "settings.platformLogin.label",
      type: "custom",
      component: PlatformAccount,
      componentProps: { platform: id },
      fullWidth: true,
      descriptionKey: "settings.platformLogin.desc",
      keywords,
    },
  ];
  const fields = new Map<string, SettingItem>();
  for (const field of settings) {
    const key = `platforms.${id}.${field.key}`;
    const item: SettingItem = {
      key,
      type: field.type,
      label: field.label,
      description: field.description,
      hideDescription: !field.description,
      binding: { store: "settings", path: key },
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
  return { id: `${id}Platform`, labelKey: "settings.section.platform", params: { name }, items };
};

const platformCategory: SettingCategory = {
  id: "platformConfig",
  icon: IconLucideUserRoundCog,
  component: platformAdapters.length ? undefined : PlatformUnavailable,
  sections: [
    {
      id: "onlinePlatform",
      visible: () => platformAdapters.length > 1,
      items: [
        {
          key: "activeProviderId",
          type: "select",
          binding: { store: "settings", path: "activeProviderId" },
          options: platformAdapters.map(({ id, name }) => ({ value: id, label: name })),
        },
      ],
    },
    ...platformAdapters.map(accountSection),
  ],
};

export default platformCategory;
