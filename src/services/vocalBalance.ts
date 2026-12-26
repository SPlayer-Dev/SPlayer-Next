import { ref, shallowRef, type Ref } from "vue";
import { watchImmediate } from "@vueuse/core";
import type { VocalBalanceState } from "@shared/types/vocalBalance";

/**
 * 仅在面板显示时订阅人声分离状态，重新打开时以最新快照为准
 * @param open - 面板是否打开
 * @returns 当前状态、读取错误及重试方法
 */
export const useVocalBalanceState = (open: Ref<boolean>) => {
  const state = shallowRef<VocalBalanceState | null>(null);
  const error = ref(false);
  let revision = 0;

  /** 读取面板快照，查询期间收到的新推送优先 */
  const refresh = async (): Promise<void> => {
    const request = ++revision;
    error.value = false;
    try {
      const snapshot = await window.api.vocalBalance.getState();
      if (request === revision) state.value = snapshot;
    } catch {
      if (request === revision) error.value = true;
    }
  };

  watchImmediate(open, (visible, _, onCleanup) => {
    if (!visible) return;
    state.value = null;
    const unsubscribe = window.api.vocalBalance.onStateChanged((snapshot) => {
      revision++;
      error.value = false;
      state.value = snapshot;
    });
    onCleanup(() => {
      revision++;
      unsubscribe();
    });
    void refresh();
  });
  return { state, error, refresh };
};
