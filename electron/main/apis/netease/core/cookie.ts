export { cookieToJson } from "../../shared/cookie";

/**
 * 将对象转换为 cookie 字符串
 * @param cookie 对象
 * @returns cookie 字符串
 */
export const cookieObjToString = (cookie: Record<string, string | number | boolean>): string =>
  Object.keys(cookie)
    .map((key) => `${encodeURIComponent(key)}=${encodeURIComponent(String(cookie[key]))}`)
    .join("; ");
