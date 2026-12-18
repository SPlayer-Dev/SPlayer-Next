import type { PlatformProfile } from "@shared/types/platform";

type Commit = () => PlatformProfile | void;

/** 每个平台仅保留当前轮询的提交操作，凭据不经过渲染进程 */
export const createQrLogin = () => {
  let current: { key: string; commit?: Commit } | undefined;
  let timeout: ReturnType<typeof setTimeout> | undefined;

  /**
   * 切换登录方式时取消轮询，旧弹窗关闭不能影响新扫码
   * @param key - 仅取消指定二维码，缺省时取消当前平台的扫码
   */
  const cancel = (key?: string): void => {
    if (key !== undefined && current?.key !== key) return;
    clearTimeout(timeout);
    current = undefined;
  };

  /**
   * 将异步响应绑定到发起查询时的二维码，超时丢弃未提交凭据
   * @param key - 二维码标识
   * @returns 暂存确认结果的方法
   */
  const begin = (key: string) => {
    if (!key) throw new Error("缺少二维码标识");
    cancel();
    const attempt = { key };
    current = attempt;
    return (commit: Commit): void => {
      if (current !== attempt) return;
      current.commit = commit;
      timeout = setTimeout(cancel, 30_000);
    };
  };

  /**
   * 仅允许当前弹窗确认一次
   * @param key - 二维码标识
   * @returns 扫码响应中已有的基础资料
   */
  const commit = (key: string): PlatformProfile | void => {
    if (current?.key !== key || !current.commit) throw new Error("扫码登录已失效");
    const save = current.commit;
    cancel();
    return save();
  };
  return { begin, cancel, commit };
};
