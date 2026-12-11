<script setup lang="ts">
import { useDataStore } from "@/stores/data";
import { useUserStore } from "@/stores/user";
import { toast } from "@/composables/useToast";
import { getPlatformAccountAdapter } from "@/apis/login/platform";
import { PLATFORM_SHORT_NAME, type Platform, type PlatformProfile } from "@shared/types/platform";
import type { DropdownMenuItem } from "@/components/ui/SDropdownMenu.vue";

defineOptions({ inheritAttrs: false });

const { t } = useI18n();
const dataStore = useDataStore();
const userStore = useUserStore();

const props = defineProps<{ platform: Platform }>();
const adapter = computed(() =>
  props.platform === "netease" ? undefined : getPlatformAccountAdapter(props.platform),
);
const platformName = computed(() => PLATFORM_SHORT_NAME[props.platform]);

const profile = computed(() => {
  if (props.platform !== "netease") return dataStore.getPlatformProfile(props.platform);
  const ncmProfile = userStore.profile;
  return (
    ncmProfile && {
      userId: ncmProfile.userId,
      nickname: ncmProfile.nickname,
      avatarUrl: ncmProfile.avatarUrl,
      isVip: !!ncmProfile.vipType,
    }
  );
});
const confirmOpen = ref(false);
const cookieModalOpen = ref(false);
const qrModalOpen = ref(false);
const selectedQrKey = ref<string>("");

const qrDropdownItems = computed<DropdownMenuItem[]>(() => {
  if (!adapter.value?.qrLoginOptions) return [];
  return adapter.value.qrLoginOptions.map((opt) => ({
    key: opt.key,
    label: t(opt.labelKey),
  }));
});

const qrOption = computed(() =>
  adapter.value?.qrLoginOptions?.find((option) => option.key === selectedQrKey.value),
);

const activeQrAdapter = computed(() => {
  return (
    qrOption.value?.adapter ?? adapter.value?.qrLoginOptions?.[0]?.adapter ?? adapter.value?.qrLogin
  );
});

/** 打开 QM 所选扫码方式 */
const handleQrOptionSelect = (key: string): void => {
  selectedQrKey.value = key;
  qrModalOpen.value = true;
};

/** 打开当前平台的扫码登录弹窗 */
const openSingleQrModal = (): void => {
  if (adapter.value?.qrLoginOptions?.length) {
    selectedQrKey.value = adapter.value.qrLoginOptions[0].key;
  }
  qrModalOpen.value = true;
};

/** 打开当前平台的 Cookie 登录弹窗 */
const openCookieModal = (): void => {
  cookieModalOpen.value = true;
};

/**
 * 刷新 QM 或 KG 登录状态，忽略旧账号的查询结果
 * @param keepProfileOnFailure - 查询失败时保留扫码已确认的资料
 */
const refresh = async (keepProfileOnFailure = false): Promise<void> => {
  const { platform } = props;
  const account = adapter.value;
  if (!account) return;
  const current = dataStore.getPlatformProfile(platform);
  const latest = await account.fetchProfile();
  if ((latest || !keepProfileOnFailure) && current === dataStore.getPlatformProfile(platform)) {
    dataStore.setPlatformProfile(platform, latest);
  }
};

onMounted(() => void refresh());

/** 退出当前平台账号并同步共享登录状态 */
const handleDisconnect = async (): Promise<void> => {
  const { platform } = props;
  const account = adapter.value;
  confirmOpen.value = false;
  if (account) {
    await account.logout();
    dataStore.clearPlatformProfile(platform);
  } else {
    await userStore.logout();
  }
  toast.success(t("settings.platformLogin.toast.logoutDone", { name: platformName.value }));
};

/**
 * 保存平台 Cookie 并验证账号资料
 * @param value - 用户输入的 Cookie
 * @returns 是否登录成功
 */
const submitCookie = async (value: string): Promise<boolean> => {
  const { platform } = props;
  const account = adapter.value;
  if (!account?.setCookie) return false;
  try {
    const ok = await account.setCookie(value);
    if (!ok) {
      toast.error(t("settings.platformLogin.toast.cookieInvalid"));
      return false;
    }

    const latest = await account.fetchProfile();
    if (latest) {
      dataStore.setPlatformProfile(platform, latest);
      qrModalOpen.value = false;
      toast.success(t("settings.platformLogin.toast.cookieSuccess", { name: platformName.value }));
      return true;
    }
    await account.logout();
    dataStore.clearPlatformProfile(platform);
  } catch (err) {
    console.error(err);
  }
  toast.error(t("settings.platformLogin.toast.cookieInvalid"));
  return false;
};

/**
 * 使用扫码确认的资料完成登录，再补齐账号详情
 * @param qrProfile - KG 已提交凭据对应的基础资料
 */
const handleQrSuccess = async (qrProfile?: PlatformProfile): Promise<void> => {
  if (qrProfile) {
    dataStore.setPlatformProfile(props.platform, qrProfile);
    void refresh(true);
  } else {
    await refresh();
  }
  if (!profile.value) {
    toast.error(t("settings.platformLogin.toast.loginFailed", { name: platformName.value }));
    return;
  }
  qrModalOpen.value = false;
  toast.success(
    t("settings.platformLogin.toast.loginSuccess", {
      name: platformName.value,
      user: profile.value.nickname,
    }),
  );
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
            profile
              ? `${adapter?.userIdLabel ?? "ID"}: ${profile.userId}`
              : t("settings.platformLogin.desc")
          }}
        </div>
      </div>
    </div>

    <div class="shrink-0 flex items-center gap-2">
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
        <SButton
          v-if="platform === 'netease' || adapter?.setCookie"
          variant="secondary"
          size="small"
          @click="openCookieModal"
        >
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
          v-else-if="activeQrAdapter || platform === 'netease'"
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

  <!-- 二维码登录弹窗 -->
  <LoginDialog
    v-if="platform === 'netease'"
    v-model:open="qrModalOpen"
    v-model:cookie-open="cookieModalOpen"
  />
  <QrLoginDialog
    v-else-if="activeQrAdapter"
    :key="selectedQrKey"
    v-model:open="qrModalOpen"
    :paused="cookieModalOpen"
    :title="t('login.platformTitle', { name: platformName })"
    :method="qrOption ? t(qrOption.labelKey) : undefined"
    :adapter="activeQrAdapter"
    :cookie-login="adapter?.setCookie ? openCookieModal : undefined"
    @success="handleQrSuccess"
  />

  <LoginCookieDialog
    v-if="adapter?.setCookie"
    v-model:open="cookieModalOpen"
    :platform="platform"
    :submit-cookie="submitCookie"
  />
</template>
