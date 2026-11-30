/** 用户选择的分离模式 */
export type VocalBalanceModel = "fast" | "quality";

/** 渲染端显示的人声平衡与分离组件状态 */
export interface VocalBalanceState {
  model: VocalBalanceModel;
  /** -1 为伴奏端，0 为原声，1 为人声端 */
  balance: number;
  component: "missing" | "downloading" | "ready" | "error" | "unsupported";
  status: "idle" | "preparing" | "ready" | "slow" | "error";
  /** 本次组件安装已下载和需要下载的字节数 */
  received: number;
  total: number;
  error?: string;
}

/** 播放器内的人声与伴奏调节接口 */
export interface VocalBalanceApi {
  /**
   * 查询分离组件、当前声部和下载进度
   * @returns 当前调节状态
   */
  getState(): Promise<VocalBalanceState>;
  /**
   * 调节伴奏和人声的相对响度
   * @param value - 从 -1 到 1 的偏向值，0 为原声
   */
  setBalance(value: number): Promise<void>;
  /**
   * 切换分离模型并保留当前偏向
   * @param model - 快速或高音质模式
   */
  setModel(model: VocalBalanceModel): Promise<void>;
  /** 下载并安装缺少的分离组件 */
  install(): Promise<void>;
  /** 取消当前组件安装 */
  cancelInstall(): Promise<void>;
  /**
   * 订阅分离和组件安装状态
   * @param listener - 接收最新状态的回调
   * @returns 取消订阅的函数
   */
  onStateChanged(listener: (state: VocalBalanceState) => void): () => void;
}
