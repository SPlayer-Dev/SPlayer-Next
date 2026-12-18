<script setup lang="ts">
import { toast } from "@/composables/useToast";
import { useAccountStore } from "@/stores/account";
import { getPlatformAdapter } from "@/services/platform";
import { PLATFORM_SHORT_NAME, type Platform } from "@shared/types/platform";
import type { DropdownMenuItem } from "@/components/ui/SDropdownMenu.vue";

defineOptions({ inheritAttrs: false });

const accounts = useAccountStore();
const { t } = useI18n();
const props = defineProps<{ platform: Platform }>();
const adapter = computed(() => getPlatformAdapter(props.platform).auth);
const platformName = computed(() => PLATFORM_SHORT_NAME[props.platform]);

const profile = computed(() => accounts.getProfile(props.platform));
const confirmOpen = ref(false);
// 退出确认仅对打开弹窗时的会话有效
watch(
  () => accounts.snapshots[props.platform],
  () => {
    confirmOpen.value = false;
  },
  { flush: "sync" },
);
const cookieModalOpen = ref(false);
const qrModalOpen = ref(false);
const selectedQrKey = ref<string>("");

const qrDropdownItems = computed<DropdownMenuItem[]>(() => {
  if (!adapter.value.qrLoginOptions) return [];
  return adapter.value.qrLoginOptions.map((opt) => ({
    key: opt.key,
    label: t(opt.labelKey),
  }));
});

/** 打开所选的扫码授权方式 */
const handleQrOptionSelect = (key: string): void => {
  selectedQrKey.value = key;
  qrModalOpen.value = true;
};

/** 打开当前平台的扫码登录弹窗 */
const openSingleQrModal = (): void => {
  if (adapter.value.qrLoginOptions?.length) {
    selectedQrKey.value = adapter.value.qrLoginOptions[0].key;
  }
  qrModalOpen.value = true;
};

/** 打开当前平台的 Cookie 登录弹窗 */
const openCookieModal = (): void => {
  cookieModalOpen.value = true;
};

/** 退出当前平台账号并同步共享登录状态 */
const handleDisconnect = async (): Promise<void> => {
  if (!confirmOpen.value || !profile.value) return;
  confirmOpen.value = false;
  try {
    await accounts.logout(props.platform);
  } catch {
    toast.error(t("settings.platformLogin.toast.logoutFailed", { name: platformName.value }));
    return;
  }
  toast.success(t("settings.platformLogin.toast.logoutDone", { name: platformName.value }));
};
</script>

<template>
  <div
    v-bind="$attrs"
    class="flex items-center justify-between gap-4 rounded-xl bg-surface-panel border border-solid border-outline-variant/15 px-4 py-3.5"
  >
    <div class="flex items-center gap-3 min-w-0 flex-1">
      <span
        v-if="profile?.avatarUrl"
        class="size-10 rounded-full overflow-hidden bg-on-surface/10 flex items-center justify-center shrink-0 border border-solid border-outline-variant/20"
      >
        <img
          :src="profile.avatarUrl"
          alt="avatar"
          class="size-full object-cover"
          referrerpolicy="no-referrer"
        />
      </span>
      <div
        v-else
        class="size-10 rounded-xl bg-on-surface/6 flex items-center justify-center text-on-surface-variant shrink-0"
      >
        <IconLucideMusic class="size-5" />
      </div>
      <div class="min-w-0">
        <div class="flex items-center gap-2 text-base">
          <span class="truncate">
            {{
              profile ? profile.nickname : t("settings.platformLogin.title", { name: platformName })
            }}
          </span>
          <STag v-if="profile?.isVip" size="small" round>VIP</STag>
        </div>
        <div class="text-sm text-on-surface-variant/70 mt-0.5 truncate">
          {{
            profile ? `${adapter.userIdLabel}: ${profile.userId}` : t("settings.platformLogin.desc")
          }}
        </div>
      </div>
    </div>

    <div class="shrink-0 flex items-center gap-2">
      <AccountCheckInButton :platform="platform" />
      <SButton
        v-if="profile"
        variant="secondary"
        size="small"
        type="error"
        @click="confirmOpen = true"
      >
        <template #icon>
          <IconLucideUnplug class="size-4" />
        </template>
        {{ t("settings.platformLogin.logout") }}
      </SButton>
      <template v-else>
        <SButton v-if="adapter.setCookie" variant="secondary" size="small" @click="openCookieModal">
          <template #icon>
            <IconLucideKey class="size-3.5" />
          </template>
          {{ t("settings.platformLogin.manualCookie") }}
        </SButton>

        <!-- 多扫码方式下拉菜单 -->
        <SDropdownMenu
          v-if="qrDropdownItems.length > 1"
          :items="qrDropdownItems"
          @select="handleQrOptionSelect"
        >
          <template #trigger>
            <SButton variant="secondary" size="small" type="primary">
              <template #icon><IconLucideQrCode class="size-4" /></template>
              {{ t("settings.platformLogin.loginQr") }}
              <template #extra>
                <IconLucideChevronDown class="size-3.5 ml-0.5 opacity-70" />
              </template>
            </SButton>
          </template>
        </SDropdownMenu>

        <!-- 单扫码方式按钮 -->
        <SButton
          v-else-if="adapter.qrLogin"
          variant="secondary"
          size="small"
          type="primary"
          @click="openSingleQrModal"
        >
          <template #icon><IconLucideQrCode class="size-4" /></template>
          {{ t("settings.platformLogin.loginQr") }}
        </SButton>
      </template>
    </div>
  </div>

  <!-- 退出确认弹窗 -->
  <SDialog
    v-model:open="confirmOpen"
    :title="t('settings.platformLogin.logoutTitle', { name: platformName })"
    width="400px"
  >
    <p class="text-sm text-on-surface-variant">
      {{
        t("settings.platformLogin.logoutConfirm", {
          name: platformName,
          user: profile?.nickname || "",
        })
      }}
    </p>
    <template #footer="{ close }">
      <SButton variant="tertiary" @click="close">{{ t("common.cancel") }}</SButton>
      <SButton variant="secondary" type="error" @click="handleDisconnect">
        {{ t("common.confirm") }}
      </SButton>
    </template>
  </SDialog>

  <LoginDialog
    :key="selectedQrKey"
    v-model:open="qrModalOpen"
    v-model:cookie-open="cookieModalOpen"
    :platform="platform"
    :qr-key="selectedQrKey"
  />
</template>
