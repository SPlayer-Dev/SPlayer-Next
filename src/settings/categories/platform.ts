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
