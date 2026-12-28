/** 平台设置项公共配置 */
interface PlatformSettingBase {
  /** 为 `true` 时，修改此设置会触发播放器重新校验当前账号会话 */
  sessionScoped?: boolean;
  /** 平台内唯一的设置键，通过 `context.settings.get(key)` 读取 */
  key: string;
  /** 设置页显示的标题 */
  label: string;
  /** 标题下方的补充说明 */
  description?: string;
  /** 是否在设置项旁显示 Beta 标记 */
  beta?: boolean;
  /** 关联前面声明的开关设置键；父开关关闭时当前项会置灰禁用 */
  parent?: string;
  /** 开启开关或切换选项前弹出确认对话框（关闭开关时不触发） */
  confirm?: {
    /** 确认框标题 */
    title: string;
    /** 说明变更影响的提示内容 */
    content: string;
  };
}

/** 单选控件选项 */
export interface SelectOption {
  /** 显示文案 */
  label: string;
  /** 选中后保存的值 */
  value: string;
}

/** 平台开关设置 */
export interface PlatformSwitchSetting extends PlatformSettingBase {
  /** 开关控件 */
  type: "switch";
  /** 默认开关状态 */
  default: boolean;
}

/** 平台单选设置 */
export interface PlatformSelectSetting extends PlatformSettingBase {
  /** 单选控件 */
  type: "select";
  /** 默认选中的 `options[].value` */
  default: string;
  /** 候选项列表（1–128 项） */
  options: readonly SelectOption[];
}

/** 平台设置项（仅支持开关与单选） */
export type PlatformSetting = PlatformSwitchSetting | PlatformSelectSetting;

/** 平台设置值映射表 */
export type PlatformOptions = Record<string, boolean | string>;

/**
 * 插件顶层设置控件类型
 * - `switch` 开关（`boolean`）
 * - `number` 数字输入框（`number`）
 * - `text` 文本输入框（`string`）
 * - `select` 单选列表（`string`）
 */
export type PluginSettingType = "switch" | "number" | "text" | "select";

/** 插件顶层设置项配置 */
export interface PluginSettingItem {
  /** 插件内唯一的设置键，通过 `context.getSetting(key)` 读取 */
  key: string;
  /** 控件类型 */
  type: PluginSettingType;
  /** 设置页显示的标题 */
  label: string;
  /** 补充说明 */
  description?: string;
  /** 默认值，类型需与 `type` 对应 */
  default: boolean | number | string;
  /** 数字输入框最小值（含） */
  min?: number;
  /** 数字输入框最大值（含） */
  max?: number;
  /** 文本输入框占位提示 */
  placeholder?: string;
  /** 单选列表候选项（1–128 项） */
  options?: SelectOption[];
}
