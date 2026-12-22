import type { PlatformSetting } from "@/services/platform/types";

/** KG 平台设置，按界面展示顺序声明 */
export const settings: readonly PlatformSetting[] = [
  {
    key: "autoCheckIn",
    type: "switch",
    default: false,
    label: "自动领取概念版会员",
    description: "每天自动签到并领取会员",
  },
  {
    key: "loginVersion",
    type: "select",
    default: "concept",
    beta: true,
    label: "登录版本",
    description: "切换后需重新扫码登录",
    options: [
      { value: "standard", label: "标准版" },
      { value: "concept", label: "概念版" },
    ],
    confirm: {
      title: "切换登录版本",
      content:
        "切换版本后需要重新登录。新登录会替换原版本的凭据，在此之前可切回原版本恢复会话。确定切换吗？",
    },
  },
];
