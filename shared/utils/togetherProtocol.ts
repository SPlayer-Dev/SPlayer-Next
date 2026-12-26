/** NCM 一起听的轮询和实时消息共用同一套字段校验 */
import {
  isValidTogetherCounter,
  isValidTogetherProgress,
  isValidTogetherRoomId,
  isValidTogetherSongId,
  isValidTogetherUserId,
  type TogetherPlayAction,
  type TogetherPlayStatus,
  type TogetherReportedPlay,
  type TogetherTrigger,
} from "@shared/types/together";

const VALID_ACTIONS = new Set<TogetherPlayAction>([
  "PLAY",
  "PAUSE",
  "NEXT",
  "PREVIOUS",
  "GOTO",
  "PROGRESS",
]);
const VALID_STATUSES = new Set<TogetherPlayStatus>(["PLAY", "PAUSE"]);
const VALID_TRIGGERS = new Set<TogetherTrigger>(["AUTO", "MANUAL"]);

/** 只接受非数组对象 */
export const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/** 统一房间快照和实时推送中的聊天室编号，数值必须能无损转换 */
export const readChatRoomId = (value: unknown): string | undefined => {
  if (typeof value === "string") return isValidTogetherRoomId(value) ? value : undefined;
  if (typeof value === "number" && Number.isSafeInteger(value) && value > 0) return String(value);
  return undefined;
};

/** 校验安全计数值 */
export const readCounter = (v: unknown): number | null => {
  if (typeof v !== "number") return null;
  return isValidTogetherCounter(v) ? v : null;
};

/** 把合法用户编号转成字符串，空值和零表示未指定 */
export const readUser = (v: unknown): string | null => {
  if (v === undefined || v === null) return "";
  if (typeof v === "number") {
    if (!isValidTogetherCounter(v)) return null;
    return v === 0 ? "" : String(v);
  }
  if (typeof v === "string") {
    if (v === "" || v === "0") return "";
    return isValidTogetherUserId(v) ? v : null;
  }
  return null;
};

/** 读取可选歌曲编号，拒绝丢失精度的数值 */
export const readOptionalSong = (v: unknown): string | null => {
  if (v === undefined || v === null || v === "" || v === "0" || v === 0) return "";
  if (typeof v === "number") {
    if (!isValidTogetherCounter(v)) return null;
    const s = String(v);
    return isValidTogetherSongId(s) ? s : null;
  }
  if (typeof v === "string") {
    return isValidTogetherSongId(v) ? v : null;
  }
  return null;
};

/** 校验服务端播放指令，统一推送与快照中的标识和进度 */
export const parseReportedPlay = (v: unknown): TogetherReportedPlay | null => {
  if (!isRecord(v)) return null;
  const action = v.commandType as TogetherPlayAction;
  const status = v.playStatus as TogetherPlayStatus;
  if (!VALID_ACTIONS.has(action) || !VALID_STATUSES.has(status)) return null;

  const progressMs = readCounter(v.progress);
  const clientSeq = readCounter(v.clientSeq);
  const serverSeq = readCounter(v.serverSeq);
  const userId = readUser(v.userId);
  const former = readOptionalSong(v.formerSongId);
  const target = readOptionalSong(v.targetSongId);
  if (
    progressMs === null ||
    !isValidTogetherProgress(progressMs) ||
    clientSeq === null ||
    serverSeq === null ||
    userId === null ||
    former === null ||
    target === null
  ) {
    return null;
  }

  let trigger: TogetherTrigger | undefined;
  if (v.triggerType !== undefined && v.triggerType !== null) {
    if (!VALID_TRIGGERS.has(v.triggerType as TogetherTrigger)) return null;
    trigger = v.triggerType as TogetherTrigger;
  }

  return { action, status, former, target, progressMs, clientSeq, serverSeq, userId, trigger };
};
