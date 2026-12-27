import { net } from "electron";
import type { HostRequestOptions, HostRequestResult } from "@splayer/sdk";
import {
  REQUEST_DEFAULT_TIMEOUT,
  REQUEST_MAX_TIMEOUT,
  INSTALL_URL_MAX_SIZE,
  INSTALL_URL_TIMEOUT,
  PluginErrorCodes,
} from "@shared/defaults/plugin-api";

/**
 * 下载发行包，读取过程中限制字节数，不接受用户凭据
 * @param url - 插件发行包或市场索引地址
 * @param redirect - 下载重定向策略
 * @returns 满足大小限制的完整内容
 */
export const fetchPackage = async (
  url: string,
  redirect: RequestRedirect = "follow",
): Promise<Buffer> => {
  const parsed = new URL(url);
  if (parsed.username || parsed.password) throw new Error("插件下载地址不能包含账号凭据");
  const isLoopback = parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1";
  if (parsed.protocol !== "https:" && !(parsed.protocol === "http:" && isLoopback)) {
    throw new Error(`protocol not allowed: ${parsed.protocol}`);
  }
  const resp = await net.fetch(url, {
    method: "GET",
    redirect,
    credentials: "omit",
    signal: AbortSignal.timeout(INSTALL_URL_TIMEOUT),
  });
  if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
  // 实际读取时仍需累计字节数
  const lenHeader = resp.headers.get("content-length");
  if (lenHeader && Number(lenHeader) > INSTALL_URL_MAX_SIZE) {
    await resp.body?.cancel();
    throw new Error("插件包过大");
  }
  if (!resp.body) throw new Error("插件包为空");
  const reader = resp.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.length;
    if (total > INSTALL_URL_MAX_SIZE) {
      await reader.cancel();
      throw new Error("插件包过大");
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks, total);
};

/**
 * 校验地址与请求参数并通过宿主发送请求
 * @param url - 请求地址
 * @param opts - 请求方法、头部与正文等参数
 * @param signal - 调用方取消信号
 * @returns 响应状态、头部和正文
 */
export const hostRequest = async (
  url: string,
  opts: HostRequestOptions = {},
  signal?: AbortSignal,
): Promise<HostRequestResult> => {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw Object.assign(new Error(`invalid url: ${url}`), {
      code: PluginErrorCodes.URL_NOT_ALLOWED,
    });
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw Object.assign(new Error(`protocol not allowed: ${parsed.protocol}`), {
      code: PluginErrorCodes.URL_NOT_ALLOWED,
    });
  }

  const timeoutMs = Math.min(
    Math.max(opts.timeout ?? REQUEST_DEFAULT_TIMEOUT, 1_000),
    REQUEST_MAX_TIMEOUT,
  );
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);

  // 仅发送视图覆盖的字节，避免泄漏共享的底层缓冲区
  let body: BodyInit | undefined;
  if (opts.body != null) {
    if (typeof opts.body === "string") body = opts.body;
    else if (opts.body instanceof ArrayBuffer) body = opts.body;
    else {
      const u8 = opts.body as Uint8Array;
      body = u8.buffer.slice(u8.byteOffset, u8.byteOffset + u8.byteLength) as ArrayBuffer;
    }
  }

  try {
    const resp = await net.fetch(url, {
      method: opts.method ?? "GET",
      headers: opts.headers ?? {},
      // 只使用插件显式提供的 Cookie，避免被应用会话覆盖
      credentials: "omit",
      body,
      signal: signal ? AbortSignal.any([ctrl.signal, signal]) : ctrl.signal,
      // 让 Electron 遵循系统代理
      bypassCustomProtocolHandlers: true,
    });

    const headers: Record<string, string> = {};
    resp.headers.forEach((value, key) => {
      headers[key] = value;
    });

    let responseBody: unknown;
    const type = opts.responseType ?? "text";
    if (type === "arraybuffer") {
      responseBody = new Uint8Array(await resp.arrayBuffer());
    } else if (type === "json") {
      const text = await resp.text();
      try {
        responseBody = JSON.parse(text);
      } catch {
        responseBody = text;
      }
    } else {
      responseBody = await resp.text();
    }

    return { status: resp.status, headers, body: responseBody };
  } catch (err) {
    if ((err as Error).name === "AbortError") {
      throw Object.assign(new Error("request timeout"), {
        code: PluginErrorCodes.REQUEST_TIMEOUT,
      });
    }
    throw Object.assign(
      new Error(`network error: ${err instanceof Error ? err.message : String(err)}`),
      { code: PluginErrorCodes.NETWORK_ERROR },
    );
  } finally {
    clearTimeout(timer);
  }
};
