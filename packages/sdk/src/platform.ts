/**
 * 宿主通过模块扩展声明可用的在线平台
 * 在此接口中声明 `id` 字段可将平台 ID 限定为字符串字面量联合，独立插件可省略该声明
 */
export interface PlatformRegistry {}

/** 在线平台的稳定标识，未声明平台集合时接受任意字符串 */
export type Platform = PlatformRegistry extends {
  /** 宿主允许使用的平台 ID 集合 */
  id: infer Id extends string;
}
  ? Id
  : string;
