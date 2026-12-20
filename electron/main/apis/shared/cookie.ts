/**
 * 将 cookie 字符串转换为对象
 * @param cookie - 手动输入或接口传入的 Cookie 字符串
 * @returns 对象
 */
export const cookieToJson = (cookie: string | undefined): Record<string, string> => {
  if (!cookie) return {};
  const obj: Record<string, string> = {};
  for (const item of cookie.split(";")) {
    const eq = item.indexOf("=");
    if (eq <= 0) continue;
    obj[item.slice(0, eq).trim()] = item.slice(eq + 1).trim();
  }
  return obj;
};
