import { createOption } from "../core/option";
import type { NeteaseModule } from "../core/types";

/** NCM 每日签到，0 为安卓端，1 为网页端 */
const dailySignin: NeteaseModule = (query, request) => {
  if (query.type !== 0 && query.type !== 1) throw new Error("NCM 签到类型无效");
  return request("/api/point/dailyTask", { type: query.type }, createOption(query));
};
export default dailySignin;
