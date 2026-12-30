import { BrowserWindow, session, type Session } from "electron";
import { z } from "zod/v4";
import { pluginLog } from "@main/utils/logger";
import { getNetworkProxyUrl } from "@main/utils/proxy";
import type { Credentials } from "@splayer/sdk";

const loginOptions = z.strictObject({
  url: z.url({ protocol: /^https$/ }),
  cookieUrl: z.url({ protocol: /^https$/ }),
  hosts: z.array(z.string().min(1).max(255)).min(1).max(32),
  required: z.array(z.string().min(1).max(128)).min(1).max(16),
  title: z.string().max(128).optional(),
  userAgent: z.string().max(512).optional(),
});

const pageUrl = "https://plugin.invalid/";
const pages = new WeakMap<AbortSignal, Promise<BrowserWindow>>();
const partitions = new WeakMap<Session, { users: number; clearing?: Promise<void> }>();

/**
 * 最后一个窗口退出才释放分区，正在等待代理初始化的窗口也算占用
 * @param ses - 窗口使用的内存会话
 */
const releasePartition = (ses: Session): void => {
  const partition = partitions.get(ses);
  if (!partition || --partition.users > 0) return;
  partition.clearing = Promise.allSettled([ses.clearStorageData(), ses.closeAllConnections()]).then(
    () => {
      partitions.delete(ses);
    },
  );
};

/**
 * 网页任务使用独立内存分区，不加载播放器 preload 或访问主窗口
 * @param key - 按平台区分的内存分区
 * @param signal - 任务取消或插件停用信号
 * @param title - 需要展示给用户的窗口标题
 * @returns 只属于当前任务的浏览器窗口
 */
const createPage = async (
  key: string,
  signal: AbortSignal,
  title?: string,
): Promise<BrowserWindow> => {
  const ses = session.fromPartition(key, { cache: false });
  let partition = partitions.get(ses);
  while (partition?.clearing) {
    await partition.clearing;
    partition = partitions.get(ses);
  }
  signal.throwIfAborted();
  if (!partition) {
    partition = { users: 0 };
    partitions.set(ses, partition);
  }
  partition.users++;
  let win: BrowserWindow;
  try {
    const proxy = getNetworkProxyUrl();
    await ses.setProxy(proxy ? { mode: "fixed_servers", proxyRules: proxy } : { mode: "direct" });
    signal.throwIfAborted();
    ses.setPermissionRequestHandler((_wc, _permission, callback) => callback(false));
    ses.setPermissionCheckHandler(() => false);
    win = new BrowserWindow({
      title,
      width: 1024,
      height: 720,
      show: false,
      autoHideMenuBar: true,
      webPreferences: {
        session: ses,
        contextIsolation: true,
        sandbox: true,
        nodeIntegration: false,
        spellcheck: false,
      },
    });
  } catch (error) {
    releasePartition(ses);
    throw error;
  }
  win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  /** 任务中止时销毁未关闭的窗口 */
  const close = () => {
    if (!win.isDestroyed()) win.destroy();
  };
  signal.addEventListener("abort", close, { once: true });
  win.once("closed", () => {
    signal.removeEventListener("abort", close);
    releasePartition(ses);
  });
  return win;
};

/**
 * 仅在一个有实际网页依赖的调用内复用空白页面，调用结束便销毁
 * @param scope - 插件与平台共同确定的作用域
 * @param raw - 插件提交的网页任务
 * @param request - 标识同一次业务调用，在多步网页任务之间复用页面
 * @param signal - 本次请求结束或网页权限撤销时销毁窗口
 * @returns 网页隔离环境返回的可序列化数据
 */
export const evaluatePage = async (
  scope: string,
  raw: unknown,
  request: AbortSignal,
  signal: AbortSignal,
): Promise<unknown> => {
  const code = z
    .string()
    .min(1)
    .max(2 * 1024 * 1024)
    .parse(raw);
  let pending = pages.get(request);
  if (!pending) {
    pending = createPage("plugin-page-" + scope, signal).then(async (win) => {
      win.webContents.on("will-navigate", (event) => event.preventDefault());
      win.webContents.on("will-redirect", (event) => event.preventDefault());
      // about:blank 没有独立来源，访问 Cookie 或网页存储会抛出 SecurityError
      const ses = win.webContents.session;
      if (!ses.protocol.isProtocolHandled("https")) {
        ses.protocol.handle("https", (request) =>
          request.url === pageUrl
            ? new Response("<!doctype html>", { headers: { "Content-Type": "text/html" } })
            : ses.fetch(request, { bypassCustomProtocolHandlers: true }),
        );
      }
      await win.loadURL(pageUrl);
      return win;
    });
    pages.set(request, pending);
    signal.addEventListener("abort", () => pages.delete(request), { once: true });
  }

  // Electron 销毁网页后，正在等待的脚本可能不再返回
  const stopped = Promise.withResolvers<never>();
  /** 结束等待，确保撤销后立即向调用方报告失效 */
  const cancel = () => stopped.reject(signal.reason);
  signal.addEventListener("abort", cancel, { once: true });
  try {
    const task = pending.then((win) => {
      signal.throwIfAborted();
      return win.webContents.executeJavaScriptInIsolatedWorld(1001, [{ code }]);
    });
    return await Promise.race([task, stopped.promise]);
  } finally {
    signal.removeEventListener("abort", cancel);
  }
};

/**
 * 在独立的 HTTPS 窗口等待用户授权，关闭或取消时丢弃候选凭据
 * @param scope - 本次登录所属的插件和平台
 * @param raw - 登录地址、导航范围及结果条件
 * @param signal - 页面关闭或调用取消信号
 * @returns 用户授权后的候选会话，取消时返回空
 */
export const openLoginWindow = async (
  scope: string,
  raw: unknown,
  signal: AbortSignal,
): Promise<Credentials | null> => {
  const options = loginOptions.parse(raw);
  /**
   * 拒绝超出插件声明范围的导航与重定向
   * @param url - 待检查的页面地址
   * @returns 是否为允许的 HTTPS 登录页
   */
  const allowed = (url: string) => {
    const parsed = URL.parse(url);
    return !!parsed && parsed.protocol === "https:" && options.hosts.includes(parsed.hostname);
  };
  if (!allowed(options.url) || !allowed(options.cookieUrl)) throw new Error("登录地址不在允许范围");
  const win = await createPage("plugin-login-" + scope, signal, options.title);
  const contents = win.webContents;
  const cookies = contents.session.cookies;
  contents.on("will-navigate", (event, url) => {
    if (!allowed(url)) event.preventDefault();
  });
  contents.on("will-redirect", (event, url) => {
    if (!allowed(url)) event.preventDefault();
  });
  if (options.userAgent) contents.setUserAgent(options.userAgent);
  return new Promise((resolve) => {
    let finished = false;
    let pollTimer: NodeJS.Timeout | undefined;
    /**
     * 停止轮询并释放登录窗口，避免关窗后再次提交
     * @param value - 已取得的候选凭据，取消时为空
     */
    const finish = (value: Credentials | null) => {
      if (finished) return;
      finished = true;
      clearTimeout(pollTimer);
      if (!win.isDestroyed()) win.destroy();
      resolve(value);
    };
    /** 登录页可能频繁改写无关 Cookie，只在上一轮结束后安排下一次检查 */
    const scheduleCheck = () => {
      if (!finished && !signal.aborted) pollTimer = setTimeout(check, 1000);
    };
    /** 仅在插件要求的凭据齐全时结束登录，临时读取失败时继续等待 */
    const check = async () => {
      try {
        const records = await cookies.get({ url: options.cookieUrl });
        if (finished || signal.aborted) return;
        const result = Object.fromEntries(records.map(({ name, value }) => [name, value]));
        if (options.required.every((key) => Object.hasOwn(result, key) && result[key]))
          return finish(result);
      } catch {
        if (!finished && !signal.aborted) pluginLog.warn("读取网页登录状态失败，将重试", scope);
      }
      scheduleCheck();
    };
    contents.once("dom-ready", scheduleCheck);
    win.once("closed", () => finish(null));
    win.once("ready-to-show", () => {
      if (!win.isDestroyed()) win.show();
    });
    void win.loadURL(options.url).catch(() => finish(null));
  });
};
