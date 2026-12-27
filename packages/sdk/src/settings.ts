/** 平台设置共用的展示信息和可见条件 */
interface PlatformSettingBase {
  /** 修改后使当前登录环境失效，要求重新校验 */
  sessionScoped?: boolean;
  /** 平台内唯一的设置键，用于读写 `PlatformOptions` 中的对应值 */
  key: string;
  /** 设置页直接显示的名称 */
  label: string;
  /** 名称下方的补充说明，省略时隐藏说明文字 */
  description?: string;
  /** 是否在设置项旁显示 Beta 标记 */
  beta?: boolean;
  /** 同一平台中先声明的父开关键，子项缩进显示并在父开关关闭时禁用 */
  parent?: string;
  /** 启用开关或更改选项前显示的确认提示，关闭开关时无需确认 */
  confirm?: {
    /** 确认对话框的标题 */
    title: string;
    /** 说明本次变更影响的提示正文 */
    content: string;
  };
}

/** 单选控件的一项可选值 */
export interface SelectOption {
  /** 设置页展示的选项名称 */
  label: string;
  /** 选中该项时保存的值 */
  value: string;
}

/** 平台提供的开关设置 */
export interface PlatformSwitchSetting extends PlatformSettingBase {
  /** 使用开关控件 */
  type: "switch";
  /** 用户尚未保存设置时是否开启 */
  default: boolean;
}

/** 平台提供的单选设置 */
export interface PlatformSelectSetting extends PlatformSettingBase {
  /** 使用单选控件 */
  type: "select";
  /** 用户尚未保存设置时使用的值，应对应某个选项的 `value` */
  default: string;
  /** 按展示顺序排列的候选项 */
  options: readonly SelectOption[];
}

/** 单个平台设置项，由平台声明控件类型、展示文案和默认值 */
export type PlatformSetting = PlatformSwitchSetting | PlatformSelectSetting;

/** 单个平台的设置值，以设置项的 `key` 为键，开关保存布尔值，单选保存选项的 `value` */
export type PlatformOptions = Record<string, boolean | string>;

/**
 * 插件设置控件及其保存的值
 * - `switch` 开关，保存布尔值
 * - `number` 数字输入框，保存数值
 * - `text` 文本输入框，保存字符串
 * - `select` 单选列表，保存选中项的字符串值
 */
export type PluginSettingType = "switch" | "number" | "text" | "select";

/** 插件在设置页展示的一个配置项 */
export interface PluginSettingItem {
  /** 插件内唯一且稳定的键名，供 `getSetting` 和 `onSettingChange` 使用 */
  key: string;
  /** 决定控件样式和保存值类型的控件标识 */
  type: PluginSettingType;
  /** 设置页直接展示的名称 */
  label: string;
  /** 说明配置项的用途或生效条件 */
  description?: string;
  /** 用户尚未配置时采用的值，类型应与控件匹配，单选项填写对应的 `value` */
  default: boolean | number | string;
  /** 数字输入框允许的最小值 */
  min?: number;
  /** 数字输入框允许的最大值 */
  max?: number;
  /** 文本输入框为空时的提示文字 */
  placeholder?: string;
  /** 单选列表的可选项，按声明顺序展示 */
  options?: SelectOption[];
}
