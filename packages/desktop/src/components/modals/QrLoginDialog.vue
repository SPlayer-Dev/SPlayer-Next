<script setup lang="ts">
import { renderSVG } from "uqr";
import type { PlatformAdapter } from "@/services/platform";
import type { PlatformProfile, QrLoginState } from "@splayer/sdk";

const props = defineProps<{
  open: boolean;
  paused?: boolean;
  adapter: PlatformAdapter;
  methodKey: string;
  title: string;
  method?: string;
  autoFetch?: () => Promise<void>;
  cookieLogin?: () => void;
}>();
const emit = defineEmits<{
  "update:open": [value: boolean];
  success: [profile?: PlatformProfile];
}>();
const { t } = useI18n();

const qrUrl = ref("");
const key = ref("");
const state = ref<QrLoginState | "loading" | "load-error" | "poll-error">("loading");
const nickname = ref("");
const avatarUrl = ref("");
let attempt: AbortController | undefined;
let checking = false;

const hasError = computed(() => state.value === "load-error" || state.value === "poll-error");
const tip = computed(() => {
  if (state.value === "scanned") return t("login.qrTipScanned");
  if (state.value === "success") return t("login.qrTipDone");
  return "";
});

/** 终止已发出的扫码请求，清理本次轮询 */
const stopAttempt = (): void => {
  stopPolling();
  attempt?.abort();
  attempt = undefined;
  key.value = "";
};

/** 只有上一轮结束后才安排下一次状态查询 */
const schedulePoll = (): void => {
  if (
    props.open &&
    !props.paused &&
    !checking &&
    key.value &&
    (state.value === "waiting" || state.value === "scanned")
  ) {
    startPolling();
  }
};

/** 生成新的二维码并启动轮询 */
const refresh = async (): Promise<void> => {
  if (!props.open || (attempt && state.value === "loading")) return;
  stopAttempt();
  if (state.value !== "expired") qrUrl.value = "";
  if (!qrUrl.value) state.value = "loading";
  nickname.value = "";
  avatarUrl.value = "";
  const current = new AbortController();
  attempt = current;
  try {
    const { adapter, methodKey: method } = props;
    const result = await adapter.invoke("auth.qrCreate", { method }, { signal: current.signal });
    if (attempt !== current || !props.open) return;
    if (!result.key || !result.content) throw new Error("QR code unavailable");
    key.value = result.key;
    current.signal.addEventListener(
      "abort",
      () => {
        if (state.value === "success") return;
        void adapter.invoke("auth.qrCancel", { key: result.key, method }).catch(() => {});
      },
      { once: true },
    );
    if (result.content.startsWith("data:image/") || result.content.startsWith("blob:")) {
      qrUrl.value = result.content;
    } else {
      const svg = renderSVG(result.content, {
        ecc: "H",
        border: 0,
        pixelSize: 8,
        whiteColor: "#ffffff",
        blackColor: "#000000",
      });
      qrUrl.value = `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
    }
    state.value = "waiting";
    schedulePoll();
  } catch {
    if (attempt !== current) return;
    stopAttempt();
    qrUrl.value = "";
    state.value = "load-error";
  }
};

/** 查询当前二维码的状态，忽略关闭弹窗或切换方式后的结果 */
const poll = async (): Promise<void> => {
  const current = attempt;
  const qrKey = key.value;
  const adapter = props.adapter;
  if (!current || !qrKey || !props.open || props.paused || checking) return;
  checking = true;
  try {
    const query = { key: qrKey, method: props.methodKey };
    const result = await adapter.invoke("auth.qrCheck", query, { signal: current.signal });
    if (attempt !== current || !props.open || props.paused) return;
    if (result.state === "success") {
      const profile = await adapter.invoke("auth.qrCommit", query, { signal: current.signal });
      if (attempt !== current || !props.open || props.paused) return;
      state.value = "success";
      emit("success", profile);
      return;
    }
    state.value = result.state;
    nickname.value = result.nickname ?? nickname.value;
    avatarUrl.value = result.avatarUrl ?? avatarUrl.value;
    if (result.state === "expired") void refresh();
  } catch {
    if (attempt !== current || !props.open || props.paused) return;
    stopAttempt();
    qrUrl.value = "";
    state.value = "poll-error";
  } finally {
    checking = false;
    schedulePoll();
  }
};

const { start: startPolling, stop: stopPolling } = useTimeoutFn(poll, 1500, {
  immediate: false,
});

/** 关闭扫码弹窗时立即取消当前操作 */
const updateOpen = (open: boolean): void => {
  if (!open) stopAttempt();
  emit("update:open", open);
};

/** 切到 Cookie 登录前作废扫码 */
const openCookieLogin = (): void => {
  stopAttempt();
  props.cookieLogin?.();
};

watch(
  [() => props.open, () => props.paused, () => props.adapter.instance, () => props.methodKey],
  ([open, paused, instance, method], [, , oldInstance, oldMethod]) => {
    if (!open || instance !== oldInstance || method !== oldMethod) {
      stopAttempt();
      qrUrl.value = "";
      state.value = "loading";
    }
    if (!open) return;
    if (paused) {
      stopPolling();
      if (state.value !== "success") {
        stopAttempt();
        if (!hasError.value) {
          qrUrl.value = "";
          state.value = "loading";
        }
      }
    } else if (!attempt && !hasError.value && state.value !== "success") {
      void refresh();
    } else {
      schedulePoll();
    }
  },
  { immediate: true },
);

onBeforeUnmount(stopAttempt);

defineExpose({ refresh });
</script>

<template>
  <SDialog :open="open" width="380px" @update:open="updateOpen">
    <div class="flex flex-col gap-6 py-3">
      <div class="flex flex-col gap-8">
        <header class="flex flex-col gap-4 text-on-surface">
          <div class="flex items-center gap-2.5">
            <SLogo
              :size="24"
              class="shrink-0 [&>path]:fill-current [&>path:first-child]:opacity-30"
            />
            <span class="font-logo text-lg">SPlayer Next</span>
          </div>
          <div class="flex flex-col gap-1.5">
            <h2 class="text-2xl font-semibold leading-tight">{{ title }}</h2>
            <p class="text-sm text-on-surface-variant">
              {{ method ? t("login.qrTipMethod", { name: method }) : t("login.qrTipWaiting") }}
            </p>
          </div>
        </header>
        <div class="flex flex-col items-center gap-3">
          <div class="relative grid size-52 place-items-center">
            <IconLucideScanLine
              aria-hidden="true"
              class="pointer-events-none absolute inset-0 size-full scale-[1.3] text-on-surface-variant/60 [&>path]:[stroke-width:0.25]"
            />
            <div
              class="relative size-46 overflow-hidden rounded-2xl p-3"
              :class="hasError ? 'border border-outline-variant/25 bg-surface-panel' : 'bg-white'"
            >
              <Transition name="fade" mode="out-in" type="transition">
                <div
                  v-if="hasError"
                  key="error"
                  class="flex size-full flex-col items-center justify-center gap-3 text-center"
                >
                  <span
                    class="grid size-11 place-items-center rounded-full bg-error/10 text-error"
                    aria-hidden="true"
                  >
                    <IconLucideTriangleAlert class="size-9" />
                  </span>
                  <p role="alert" class="text-xs font-medium leading-snug text-on-surface">
                    {{ t(state === "load-error" ? "login.qrLoadFailed" : "login.qrCheckFailed") }}
                  </p>
                  <SButton
                    variant="secondary"
                    type="primary"
                    size="small"
                    :disabled="paused"
                    @click="refresh"
                  >
                    <template #icon><IconLucideRefreshCw /></template>
                    {{ t("login.qrRefresh") }}
                  </SButton>
                </div>
                <div v-else-if="qrUrl" class="size-full">
                  <img
                    :src="qrUrl"
                    alt="QR"
                    class="size-full transition-[opacity,filter] duration-200"
                    :class="{
                      'opacity-30 blur-4': state === 'scanned',
                      'opacity-40': state === 'expired',
                    }"
                  />
                </div>
                <SLoading v-else class="absolute inset-0 m-auto size-6 text-gray-400" />
              </Transition>
              <Transition name="fade">
                <div
                  v-if="state === 'scanned'"
                  class="absolute inset-0 flex flex-col items-center justify-center gap-1.5"
                >
                  <img
                    v-if="avatarUrl"
                    :src="avatarUrl"
                    alt="avatar"
                    class="size-12 rounded-full object-cover"
                  />
                  <div class="text-xs font-semibold text-gray-900">
                    {{ nickname || t("login.qrScanned") }}
                  </div>
                </div>
              </Transition>
              <div
                v-if="state === 'expired'"
                class="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-white/75 text-xs font-medium text-gray-700"
              >
                <SLoading class="size-5" />
                {{ t("login.qrTipExpired") }}
              </div>
            </div>
          </div>
          <p role="status" class="min-h-4 text-center text-xs text-on-surface-variant">
            {{ tip }}
          </p>
        </div>
      </div>
      <div
        v-if="autoFetch || cookieLogin"
        class="mx-auto grid w-full gap-3"
        :class="autoFetch && cookieLogin ? 'max-w-72 grid-cols-2' : 'max-w-36'"
      >
        <SButton
          v-if="autoFetch"
          variant="ghost"
          size="small"
          block
          :disabled="paused"
          @click="autoFetch"
        >
          <template #icon><IconLucideScanLine /></template>
          {{ t("login.autoFetch") }}
        </SButton>
        <SButton
          v-if="cookieLogin"
          variant="ghost"
          size="small"
          block
          :disabled="paused"
          @click="openCookieLogin"
        >
          <template #icon><IconLucideKeyRound /></template>
          {{ t("settings.platformLogin.manualCookie") }}
        </SButton>
      </div>
    </div>
  </SDialog>
</template>
