import path from "node:path";
import { createReadStream } from "node:fs";
import fs from "node:fs/promises";
import { Readable } from "node:stream";
import { pathToFileURL } from "node:url";

/** 视频扩展名对应的 MIME 类型，用于支持分段流式响应 */
const VIDEO_MIME_MAP: Record<string, string> = {
  ".mp4": "video/mp4",
  ".m4v": "video/mp4",
  ".webm": "video/webm",
  ".mov": "video/quicktime",
  ".ogv": "video/ogg",
};

/**
 * 创建带请求取消联动的文件读取流，防止切换或清除视频时残留文件句柄
 * @param filePath - 本地磁盘文件路径
 * @param signal - 请求取消信号
 * @param range - 可选的起止字节区间
 * @returns Web ReadableStream
 */
const createAbortableFileStream = (
  filePath: string,
  signal: AbortSignal,
  range?: { start: number; end: number },
): ReadableStream => {
  const nodeStream = createReadStream(filePath, range);
  const onAbort = (): void => {
    nodeStream.destroy();
  };
  if (signal.aborted) {
    nodeStream.destroy();
  } else {
    signal.addEventListener("abort", onAbort, { once: true });
    nodeStream.once("close", () => signal.removeEventListener("abort", onAbort));
  }
  return Readable.toWeb(nodeStream) as ReadableStream;
};

/**
 * 解析并响应 cache:// 协议请求，视频与带 Range 头的请求走分段流传输以支持循环和跳转
 * @param request - 协议请求对象
 * @param root - 缓存根目录绝对路径
 * @param scheme - 协议名
 * @param fallbackFetch - 普通静态资源的回退获取方法
 * @returns 协议响应
 */
export const resolveCacheResponse = async (
  request: Request,
  root: string,
  scheme: string,
  fallbackFetch: (fileUrl: string) => Response | Promise<Response>,
): Promise<Response> => {
  const withoutQuery = request.url.split("?")[0];
  const relativePath = decodeURIComponent(withoutQuery.slice(`${scheme}://`.length));
  const resolved = path.resolve(root, relativePath);
  const rootWithSep = root.endsWith(path.sep) ? root : root + path.sep;
  if (resolved !== root && !resolved.startsWith(rootWithSep)) {
    return new Response(null, { status: 403 });
  }

  const ext = path.extname(resolved).toLowerCase();
  const videoMime = VIDEO_MIME_MAP[ext];
  const rangeHeader = request.headers.get("range");
  if (videoMime || rangeHeader) {
    let total = 0;
    try {
      const stat = await fs.stat(resolved);
      if (!stat.isFile()) return new Response(null, { status: 404 });
      total = stat.size;
    } catch {
      return new Response(null, { status: 404 });
    }

    if (rangeHeader) {
      const match = /^bytes=(\d*)-(\d*)$/i.exec(rangeHeader.trim());
      if (!match || (match[1] === "" && match[2] === "") || total === 0) {
        return new Response(null, {
          status: 416,
          headers: { "Content-Range": `bytes */${total}` },
        });
      }
      const start =
        match[1] === ""
          ? Math.max(0, total - Number.parseInt(match[2], 10))
          : Number.parseInt(match[1], 10);
      const end =
        match[1] === ""
          ? total - 1
          : match[2]
            ? Math.min(Number.parseInt(match[2], 10), total - 1)
            : total - 1;
      if (Number.isNaN(start) || Number.isNaN(end) || start > end || start >= total) {
        return new Response(null, {
          status: 416,
          headers: { "Content-Range": `bytes */${total}` },
        });
      }
      return new Response(createAbortableFileStream(resolved, request.signal, { start, end }), {
        status: 206,
        headers: {
          "Accept-Ranges": "bytes",
          "Content-Range": `bytes ${start}-${end}/${total}`,
          "Content-Length": String(end - start + 1),
          ...(videoMime ? { "Content-Type": videoMime } : {}),
        },
      });
    }

    return new Response(createAbortableFileStream(resolved, request.signal), {
      status: 200,
      headers: {
        "Accept-Ranges": "bytes",
        "Content-Length": String(total),
        ...(videoMime ? { "Content-Type": videoMime } : {}),
      },
    });
  }

  return fallbackFetch(pathToFileURL(resolved).toString());
};
