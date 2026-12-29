import type { Dispatcher1Wrapper } from "undici";

let proxyUrl: string | null = null;
let agent: Dispatcher1Wrapper | undefined;

/**
 * 切换代理时让旧连接池完成在途请求，后续请求按需创建新连接池
 * @param url - 播放器当前的代理地址，关闭代理时为 null
 */
export const setPluginProxy = (url: string | null): void => {
  if (url === proxyUrl) return;
  proxyUrl = url;
  void agent?.close().catch(() => {});
  agent = undefined;
};

/**
 * 为当前插件任务绑定取消信号，长驻事件回调在发起请求时读取最新代理
 * @param lifetime - 当前任务或插件实例的取消信号
 * @returns 支持原生 Request 和流式响应的请求方法
 */
export const createPluginFetch =
  (lifetime: AbortSignal): typeof globalThis.fetch =>
  async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const custom =
      init?.signal === undefined && input instanceof Request ? input.signal : init?.signal;
    const signal = custom && custom !== lifetime ? AbortSignal.any([lifetime, custom]) : lifetime;
    signal.throwIfAborted();
    if (proxyUrl && !agent) {
      const { Dispatcher1Wrapper, ProxyAgent } = await import("undici");
      signal.throwIfAborted();
      // 等待模块加载期间，代理可能已关闭或被另一个并发请求初始化
      // Electron 内置 fetch 使用 Undici 7 的调度接口，代理库使用 Undici 8
      if (proxyUrl) agent ??= new Dispatcher1Wrapper(new ProxyAgent(proxyUrl));
    }
    const options = { ...init, signal, dispatcher: agent };
    return fetch(input, options);
  };
