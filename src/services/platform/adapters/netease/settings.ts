import type { PlatformSetting } from "@/services/platform/types";

/** NCM 平台设置，按界面展示顺序声明 */
export const settings: readonly PlatformSetting[] = [
  {
    key: "autoCheckIn",
    type: "switch",
    default: false,
    label: "自动签到",
    description: "每天首次验证账号时自动签到",
  },
  {
    key: "scrobbleEnabled",
    type: "switch",
    default: false,
    beta: true,
    label: "启用听歌打卡",
    description: "按实际收听时长同步播放记录",
    confirm: {
      title: "确认开启听歌打卡",
      content:
        "听歌打卡功能目前仍处于测试阶段，不保证上报记录会计入有效听歌次数，相关风险尚不明确\n开启后可能触发账号风控等账号安全问题，请充分了解潜在风险后谨慎开启",
    },
  },
  {
    key: "scrobbleMode",
    type: "select",
    default: "legacy",
    parent: "scrobbleEnabled",
    label: "听歌打卡方式",
    description: "选择同步播放记录时使用的上报协议",
    options: [
      { value: "legacy", label: "网页日志接口" },
      { value: "ncbl", label: "NCBL 加密接口" },
    ],
  },
  {
    key: "realIp",
    type: "switch",
    default: false,
    label: "使用真实 IP 地址",
    description: "在海外或部分地区访问受限时，可尝试开启",
  },
];
