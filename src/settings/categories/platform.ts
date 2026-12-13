import { useAccountStore } from "@/stores/account";
import { getPlatformAdapter } from "@/services/platform";
import type { SettingCategory, SettingItem } from "@/types/settings-schema";
import { defaultSystemConfig } from "@shared/defaults/settings";
import { ALL_PLATFORMS, PLATFORM_SHORT_NAME, type Platform } from "@shared/types/platform";
import PlatformAccount from "@/components/settings/custom/PlatformAccount.vue";
import IconLucideUserRoundCog from "~icons/lucide/user-round-cog";

/**
 * 复用账号设置行和登录方式的搜索词
 * @param key - 设置项键名
 * @param platform - 音乐平台
 * @param keywords - 平台独有的登录方式
 * @returns 账号设置项
 */
const accountItem = (key: string, platform: Platform, keywords: string[] = []): SettingItem => ({
  key,
  type: "custom",
  component: PlatformAccount,
  componentProps: { platform },
  fullWidth: true,
  descriptionKey: "settings.platformLogin.desc",
  keywords: ["settings.platformLogin.loginQr", "settings.platformLogin.manualCookie", ...keywords],
});

/** 复用签到设置，保存成功后尝试执行当天任务 */
const autoCheckInItem = (platform: "netease" | "kugou"): SettingItem => {
  const key = `${platform}AutoCheckIn` as const;
  return {
    key,
    type: "switch",
    binding: { store: "settings", path: "system.system." + key },
    defaultValue: defaultSystemConfig.system[key],
    /** 仅显示当前登录版本支持的能力 */
    visible: () => !!getPlatformAdapter(platform).checkIn?.available(),
    /** 未登录时由下次登录校验触发 */
    action: (enabled) => {
      if (enabled === true) void useAccountStore().checkIn(platform, true);
    },
  };
};

const platformCategory: SettingCategory = {
  id: "platformConfig",
  icon: IconLucideUserRoundCog,
  sections: [
    {
      id: "onlinePlatform",
      items: [
        {
          key: "activeProviderId",
          type: "select",
          binding: { store: "settings", path: "activeProviderId" },
          options: ALL_PLATFORMS.map((value) => ({ value, label: PLATFORM_SHORT_NAME[value] })),
        },
      ],
    },
    {
      id: "ncmPlatform",
      items: [
        accountItem("ncmAccount", "netease", ["login.autoFetch"]),
        autoCheckInItem("netease"),
        {
          key: "neteaseScrobbleEnabled",
          type: "switch",
          binding: { store: "settings", path: "system.system.neteaseScrobbleEnabled" },
          defaultValue: false,
          tag: { text: "Beta" },
          confirm: {
            when: (next) => next === true,
            titleKey: "settings.confirm.enableTitle",
            contentKey: "settings.confirm.scrobbleRiskContent",
            type: "warning",
          },
          children: [
            {
              key: "neteaseScrobbleMode",
              type: "select",
              binding: { store: "settings", path: "system.system.neteaseScrobbleMode" },
              options: [
                { value: "legacy", labelKey: "settings.neteaseScrobbleMode.legacy" },
                { value: "ncbl", labelKey: "settings.neteaseScrobbleMode.ncbl" },
              ],
              defaultValue: "legacy",
            },
          ],
        },
      ],
    },
    {
      id: "qmPlatform",
      items: [
        accountItem("qmAccount", "qqmusic", [
          "settings.platformLogin.loginQrQQ",
          "settings.platformLogin.loginQrWX",
        ]),
      ],
    },
    {
      id: "kgPlatform",
      items: [
        accountItem("kgAccount", "kugou"),
        autoCheckInItem("kugou"),
        {
          key: "kugouLoginVersion",
          type: "select",
          binding: { store: "settings", path: "system.system.kugouLoginVersion" },
          options: [
            { value: "standard", labelKey: "settings.kugouLoginVersion.standard" },
            { value: "concept", labelKey: "settings.kugouLoginVersion.concept" },
          ],
          defaultValue: defaultSystemConfig.system.kugouLoginVersion,
          tag: { text: "Beta" },
          confirm: {
            titleKey: "settings.confirm.kugouLoginVersionTitle",
            contentKey: "settings.confirm.kugouLoginVersionContent",
            type: "warning",
          },
        },
      ],
    },
  ],
};

export default platformCategory;
