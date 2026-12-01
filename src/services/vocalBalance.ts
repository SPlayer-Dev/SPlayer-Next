import {
  onBeforeUnmount,
  onMounted,
  ref,
  shallowRef,
  toValue,
  watch,
  type MaybeRefOrGetter,
} from "vue";
import type { VocalBalanceState } from "@shared/types/vocalBalance";

const state = shallowRef<VocalBalanceState | null>(null);
const error = ref("");
let observers = 0;
let unsubscribe: (() => void) | undefined;
let pending: Promise<void> | undefined;

/**
 * 读取当前状态，优先保留读取期间收到的播放与下载进度
 * @returns 本次状态读取结束时完成
 */
function refresh(): Promise<void> {
  if (pending) return pending;
  const previous = state.value;
  error.value = "";
  const request = window.api.vocalBalance
    .getState()
    .then((snapshot) => {
      if (pending === request && state.value === previous) state.value = snapshot;
    })
    .catch((reason: unknown) => {
      if (pending === request && state.value === previous)
        error.value = reason instanceof Error ? reason.message : String(reason);
    })
    .finally(() => {
      if (pending === request) pending = undefined;
    });
  pending = request;
  return request;
}

/**
 * 在播放面板和模型管理面板之间共享一次 IPC 订阅
 * @param active - 面板是否正在显示
 * @returns 当前状态、读取错误及重试方法
 */
export function useVocalBalanceState(active: MaybeRefOrGetter<boolean> = true) {
  let stop: (() => void) | undefined;
  onMounted(() => {
    stop = watch(
      () => toValue(active),
      (visible, _, onCleanup) => {
        if (!visible) return;
        if (++observers === 1) {
          unsubscribe = window.api.vocalBalance.onStateChanged((snapshot) => {
            error.value = "";
            state.value = snapshot;
          });
          void refresh();
        }
        onCleanup(() => {
          if (--observers !== 0) return;
          unsubscribe?.();
          unsubscribe = undefined;
          pending = undefined;
          state.value = null;
          error.value = "";
        });
      },
      { immediate: true },
    );
  });
  onBeforeUnmount(() => stop?.());
  return { state, error, refresh };
}
