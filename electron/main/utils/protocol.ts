import path from "node:path";
import { net, protocol, session } from "electron";
import { coreLog } from "./logger";
import { getAppCacheDir } from "./config";

/** cache:// 协议方案名 */
const SCHEME = "cache";
const STREAMING_COVER_SCHEME = "streaming-cover";
export const MAIN_PARTITION = "persist:main";

/** 按协议实例记录已注册的 scheme，避免重复注册抛错 */
const registeredSchemesByProtocol = new WeakMap<object, Set<string>>();

/**
 * 仅在未注册时绑定协议处理函数
 * @param target - 目标协议对象（全局 protocol 或 session.protocol）
 * @param scheme - 协议名
 * @param handler - 请求处理函数
 * @param scopeLabel - 日志作用域标识
 * @returns 本次是否执行了注册
 */
export const handleProtocolOnce = (
  target: Electron.Protocol,
  scheme: string,
  handler: (request: Request) => Response | Promise<Response>,
  scopeLabel = "default",
): boolean => {
  const registered = registeredSchemesByProtocol.get(target);
  const alreadyHandled = Boolean(target.isProtocolHandled?.(scheme) || registered?.has(scheme));
  if (alreadyHandled) {
    coreLog.debug(`协议 ${scheme}:// 在 ${scopeLabel} 已注册，跳过重复注册`);
    return false;
  }
  target.handle(scheme, handler);
  if (registered) {
    registered.add(scheme);
  } else {
    registeredSchemesByProtocol.set(target, new Set([scheme]));
  }
  return true;
};

/**
 * 注册 cache:// 协议方案
 * 必须在 app.whenReady 之前调用
 */
export const registerCacheScheme = (): void => {
  protocol.registerSchemesAsPrivileged([
    {
      scheme: SCHEME,
      privileges: {
        standard: true,
        corsEnabled: true,
        secure: true,
        supportFetchAPI: true,
        bypassCSP: true,
        stream: true,
      },
    },
    {
      scheme: STREAMING_COVER_SCHEME,
      privileges: {
        standard: true,
        corsEnabled: true,
        secure: true,
        supportFetchAPI: true,
        bypassCSP: true,
        stream: true,
      },
    },
  ]);
};

/** cache:// 协议的处理函数 */
const cacheHandler = (request: Request): Response | Promise<Response> => {
  // 剥离查询串：?v=xxx 仅用于封面替换后的缓存失效，不参与路径解析
  const withoutQuery = request.url.split("?")[0];
  const relativePath = decodeURIComponent(withoutQuery.slice(`${SCHEME}://`.length));
  const root = getAppCacheDir();
  const resolved = path.resolve(root, relativePath);
  // 防 cache://../ 逃逸：解析后的绝对路径必须仍在缓存根目录内
  const rootWithSep = root.endsWith(path.sep) ? root : root + path.sep;
  if (resolved !== root && !resolved.startsWith(rootWithSep)) {
    return new Response(null, { status: 403 });
  }
  return net.fetch(`file://${resolved.replace(/\\/g, "/")}`);
};

/**
 * 注册 cache:// 协议处理
 * 在 app.whenReady 之后调用
 * 格式：cache://covers/xxx.jpg、cache://artists/xxx.jpg
 */
export const handleCacheProtocol = (): void => {
  handleProtocolOnce(protocol, SCHEME, cacheHandler, "default");
};

/**
 * 在指定 partition 的 session 上注册 cache:// 协议处理
 * @param partition - 会话分区名称
 */
export const handleCacheProtocolOnPartition = (partition: string): void => {
  handleProtocolOnce(session.fromPartition(partition).protocol, SCHEME, cacheHandler, partition);
};

/**
 * 将 app-cache 下的磁盘路径转为 cache:// 协议 URL
 * @param filePath 磁盘路径（如 C:/.../app-cache/covers/xxx.jpg）
 * @returns cache://covers/xxx.jpg 或 undefined
 */
export const toCacheUrl = (filePath: string | undefined | null): string | undefined => {
  if (!filePath) return undefined;
  const relative = path.relative(getAppCacheDir(), filePath);
  // 路径不在缓存根目录下时拒绝生成 URL，避免产出可逃逸的 cache:// 链接
  if (!relative || relative.startsWith("..") || path.isAbsolute(relative)) return undefined;
  return `${SCHEME}://${relative.replace(/\\/g, "/")}`;
};
