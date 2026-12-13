/** NCM 与 KG 的每日签到按北京时间使用同一天 */
export const beijingCheckInDay = (date = new Date()): string =>
  date.toLocaleDateString("sv-SE", { timeZone: "Asia/Shanghai" });
