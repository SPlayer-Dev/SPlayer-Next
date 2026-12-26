/** NCM 房间推送的主窗口订阅，主进程持有临时连接地址 */
import {
  ipcMain,
  type IpcMainEvent,
  type WebContentsDidStartNavigationEventParams,
} from "electron";
import { getMainWindow } from "@main/window";
import { getTogetherPushSession } from "@main/apis/netease";
import { TogetherPushClient } from "@main/services/togetherPush";
import { fetchWithProxy, getNetworkProxyUrl, getProxyAgent } from "@main/utils/proxy";
import {
  isTogetherShortCode,
  isValidTogetherRoomId,
  parseTogetherInviteUrl,
  type TogetherInvite,
} from "@shared/types/together";

/** 只接受主窗口顶层文档的订阅请求 */
const fromMain = (event: Pick<IpcMainEvent, "sender" | "senderFrame">): boolean =>
  event.sender === getMainWindow()?.webContents && event.senderFrame === event.sender.mainFrame;

/** 复用当前网络代理，不在渲染进程开放通用套接字 */
const openConnection = async (url: string) => {
  const { WebSocket } = await import("undici");
  const proxy = getNetworkProxyUrl();
  return new WebSocket(url, proxy ? { dispatcher: await getProxyAgent(proxy) } : undefined);
};

/** 在退出房间、切换账号、刷新页面和窗口销毁时对称退订 */
export const registerTogetherIpc = (): void => {
  // 仅检查短链首跳的目标，不向跳转地址发起请求，也不携带账号信息
  ipcMain.handle(
    "together:resolveInvite",
    async (event, code: unknown): Promise<TogetherInvite | null> => {
      if (!fromMain(event) || !isTogetherShortCode(code)) return null;
      try {
        const response = await fetchWithProxy("https://163cn.tv/" + code, {
          redirect: "manual",
          credentials: "omit",
          signal: AbortSignal.timeout(5000),
        });
        const location = response.headers.get("location");
        await response.body?.cancel();
        if (
          ![301, 302, 303, 307, 308].includes(response.status) ||
          !location ||
          location.length > 4096
        )
          return null;
        return parseTogetherInviteUrl(location);
      } catch {
        return null;
      }
    },
  );

  let active: { id: number; close: () => void } | null = null;

  ipcMain.on("together:subscribe", (event, id: number, chatRoomId: string) => {
    if (
      !fromMain(event) ||
      !Number.isSafeInteger(id) ||
      id <= 0 ||
      typeof chatRoomId !== "string" ||
      !isValidTogetherRoomId(chatRoomId)
    )
      return;
    active?.close();
    const session = getTogetherPushSession();
    if (!session) return;
    const sender = event.sender;
    const client = new TogetherPushClient(chatRoomId, {
      getLink: session.getLink,
      open: openConnection,
      notify: (message) => {
        if (
          !sender.isDestroyed() &&
          sender === getMainWindow()?.webContents &&
          active?.close === close
        )
          sender.send("together:push", { id, event: message });
      },
    });
    const navigate = (details: WebContentsDidStartNavigationEventParams) => {
      if (details.isMainFrame && !details.isSameDocument) close();
    };
    const close = () => {
      if (active?.close !== close) return;
      active = null;
      session.signal.removeEventListener("abort", close);
      sender.off("destroyed", close);
      sender.off("render-process-gone", close);
      sender.off("did-start-navigation", navigate);
      client.close();
    };
    active = { id, close };
    sender.once("destroyed", close);
    sender.once("render-process-gone", close);
    sender.on("did-start-navigation", navigate);
    session.signal.addEventListener("abort", close, { once: true });
    client.start();
  });
  ipcMain.on("together:unsubscribe", (event, id: number) => {
    if (fromMain(event) && id === active?.id) active?.close();
  });
};
