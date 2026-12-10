<script setup lang="ts">
import { renderSVG } from "uqr";
import type { QrLoginAdapter, QrLoginState } from "@/apis/login/platform";

const props = defineProps<{
  open: boolean;
  paused?: boolean;
  adapter: QrLoginAdapter;
  title: string;
  method?: string;
  autoFetch?: () => Promise<void>;
  cookieLogin?: () => void;
}>();
const emit = defineEmits<{ "update:open": [value: boolean]; success: [] }>();
const { t } = useI18n();

const qrUrl = ref("");
const key = ref("");
const state = ref<QrLoginState>("waiting");
const nickname = ref("");
const avatarUrl = ref("");
const refreshing = ref(false);
let disposed = false;

const tip = computed(() => {
  if (state.value === "scanned") return t("login.qrTipScanned");
  if (state.value === "success") return t("login.qrTipDone");
  return "";
});

/** 仅在扫码弹窗仍可用且没有切换登录方式时轮询 */
const canPoll = (): boolean => !disposed && props.open && !props.paused;

/** 生成新的二维码并启动轮询 */
const refresh = async (): Promise<void> => {
  if (!props.open || refreshing.value) return;
  refreshing.value = true;
  pause();
  key.value = "";
  if (state.value !== "expired") qrUrl.value = "";
  nickname.value = "";
  avatarUrl.value = "";
  try {
    const result = await props.adapter.create();
    if (disposed || !props.open) return;
    key.value = result.key;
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
    if (canPoll()) resume();
  } finally {
    refreshing.value = false;
  }
};

/** 查询当前二维码的状态，忽略关闭弹窗或切换方式后的结果 */
const poll = async (): Promise<void> => {
  const currentKey = key.value;
  if (!currentKey || !canPoll()) return;
  const result = await props.adapter.check(currentKey);
  if (!canPoll() || key.value !== currentKey) return;
  state.value = result.state;
  nickname.value = result.nickname ?? nickname.value;
  avatarUrl.value = result.avatarUrl ?? avatarUrl.value;
  if (result.state === "expired") {
    pause();
    await refresh();
    return;
  }
  if (result.state === "success") {
    pause();
    emit("success");
  }
};

const { pause, resume } = useIntervalFn(poll, 1500, { immediate: false });

watch(
  [() => props.open, () => props.paused],
  ([open, paused]) => {
    if (!open) {
      pause();
      key.value = "";
      qrUrl.value = "";
      state.value = "waiting";
    } else if (paused) {
      pause();
    } else if (!key.value && !refreshing.value) {
      void refresh();
    } else if (!refreshing.value && state.value !== "success") {
      resume();
    }
  },
  { immediate: true },
);

onBeforeUnmount(() => {
  disposed = true;
  pause();
});

defineExpose({ refresh });
</script>

<template>
  <SDialog :open="open" width="380px" @update:open="emit('update:open', $event)">
    <div class="flex flex-col gap-6 py-3">
      <div class="flex flex-col gap-8">
        <header class="flex flex-col gap-4 text-on-surface">
          <div class="flex items-center gap-2.5">
            <SLogo
              :size="24"
              class="shrink-0 [&>path]:fill-current [&>path:first-child]:opacity-30"
            />
            <span class="font-logo text-base">SPlayer Next</span>
          </div>
          <div class="flex flex-col gap-1.5">
            <h2 class="text-2xl font-semibold leading-tight">{{ title }}</h2>
            <p class="text-sm text-on-surface-variant">{{ method || t("login.qrTipWaiting") }}</p>
          </div>
        </header>
        <div class="flex flex-col items-center gap-3">
          <div class="relative grid size-52 place-items-center">
            <IconLucideScanLine
              aria-hidden="true"
              class="pointer-events-none absolute inset-0 size-full scale-[1.3] text-on-surface-variant/60 [&>path]:[stroke-width:0.25]"
            />
            <div class="relative size-46 overflow-hidden rounded-2xl bg-white p-3">
              <Transition name="fade" mode="out-in" type="transition">
                <div v-if="qrUrl" class="size-full">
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
          @click="cookieLogin"
        >
          <template #icon><IconLucideKeyRound /></template>
          {{ t("settings.platformLogin.manualCookie") }}
        </SButton>
      </div>
    </div>
  </SDialog>
</template>
