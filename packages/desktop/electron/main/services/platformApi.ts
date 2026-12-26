import { callNetease, setNeteaseContext } from "@main/apis/netease";
import { callQQMusic } from "@main/apis/qqmusic";
import { callKugou, setKugouClient } from "@main/apis/kugou";
import { NeteaseRequestError } from "@main/apis/netease/core/response";
import { coreLog } from "@main/utils/logger";
import type { ApiCallResponse, Platform } from "@splayer/sdk";
import type { PlatformRequestContext } from "@shared/types/apis";

/** 仅更新内置请求所需的运行状态，不接收设置表和登录凭据 */
export const setPlatformRequestContext = (context: PlatformRequestContext): void => {
  switch (context?.platform) {
    case "netease":
      return setNeteaseContext(context.useSessionIp, context.playbackLog);
    case "kugou":
      return setKugouClient(context.client);
    default:
      throw new Error("不支持的平台请求上下文");
  }
};

/**
 * 界面和插件共用全部已注册的平台接口，沿用原始业务响应
 * @param platform - 音乐平台
 * @param name - 模块名；NCM也支持 /api/ 路径
 * @param params - 平台接口参数
 * @returns 与渲染端一致的响应包装
 */
export const callPlatformApi = async (
  platform: Platform,
  name: string,
  params: Record<string, unknown> = {},
): Promise<ApiCallResponse> => {
  try {
    switch (platform) {
      case "netease": {
        const result = await callNetease(name, params);
        return { ok: true, status: result.status, body: result.body };
      }
      case "qqmusic":
        return { ok: true, data: await callQQMusic(name, params) };
      case "kugou":
        return { ok: true, data: await callKugou(name, params) };
      default:
        throw new Error(`unknown platform: ${platform}`);
    }
  } catch (error) {
    coreLog.warn(
      `[apis] ${platform}.${name} failed`,
      error instanceof NeteaseRequestError ? error.response.status : undefined,
    );
    if (error instanceof NeteaseRequestError) {
      return {
        ok: false,
        error: error.message,
        status: error.response.status,
        body: error.response.body,
      };
    }
    return { ok: false, error: error instanceof Error ? error.message : String(error) };
  }
};
