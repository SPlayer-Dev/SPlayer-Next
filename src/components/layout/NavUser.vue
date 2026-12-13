<script setup lang="ts">
import { getPlatformAdapter } from "@/services/platform";
import { ALL_PLATFORMS, PLATFORM_SHORT_NAME, type Platform } from "@shared/types/platform";
import { useAccountStore } from "@/stores/account";
import { dialog } from "@/composables/useDialog";
import { toast } from "@/composables/useToast";
import vipImg from "@/assets/images/vip.png";
import IconLucideListMusic from "~icons/lucide/list-music";
import IconLucideDisc3 from "~icons/lucide/disc-3";
import IconLucideUserRound from "~icons/lucide/user-round";

const { t } = useI18n();
const router = useRouter();
const accounts = useAccountStore();

const loginOpen = ref(false);
const popoverOpen = ref(false);

const { activeProviderId, activeProfile: profile, activeLibrary } = storeToRefs(accounts);
const platformName = computed(() => PLATFORM_SHORT_NAME[activeProviderId.value]);
const level = computed(() => accounts.snapshots[activeProviderId.value]?.level);
const loginTarget = ref<Platform>(activeProviderId.value);
const qrKey = ref<string>();
const qrOptions = computed(() => getPlatformAdapter(activeProviderId.value).auth.qrLoginOptions);

/** 收藏计数 */
const stats = computed(() => {
  const user = activeLibrary.value;
  if (!user?.isLoggedIn || !accounts.hasFavorites) return [];
  return [
    {
      key: "playlist" as const,
      label: t("collection.playlist"),
      icon: markRaw(IconLucideListMusic),
      value:
        (user.subcount?.createdPlaylistCount || 0) + (user.subcount?.subPlaylistCount || 0) ||
        user.playlists.length,
    },
    {
      key: "album" as const,
      label: t("collection.album"),
      icon: markRaw(IconLucideDisc3),
      value: user.albums?.length,
    },
    {
      key: "artist" as const,
      label: t("artist.label"),
      icon: markRaw(IconLucideUserRound),
      value: user.subcount?.artistCount || user.artists?.length,
    },
  ].filter(
    (item) =>
      item.value !== undefined &&
      (item.key !== "playlist" || user.subscribedPlaylists) &&
      (!user.favoritesState || user.favoritesState(item.key) === "ready"),
  );
});

/** 打开当前平台的登录方式，弹窗期间固定目标平台 */
const openLogin = (method?: string): void => {
  loginTarget.value = activeProviderId.value;
  qrKey.value = method;
  popoverOpen.value = false;
  loginOpen.value = true;
};

/** 按当前浏览平台进入收藏分类 */
const handleStatClick = (key: "playlist" | "album" | "artist"): void => {
  popoverOpen.value = false;
  router.push({ path: "/favorites", query: { tab: key } });
};

/** 仅退出弹窗确认时的账号 */
const handleLogout = async (): Promise<void> => {
  const source = activeProviderId.value;
  const snapshot = accounts.snapshots[source];
  popoverOpen.value = false;
  const ok = await dialog.confirm({
    title: t("login.logoutConfirmTitle"),
    content: t("login.logoutConfirmDesc"),
    type: "warning",
  });
  if (!ok || !snapshot || accounts.snapshots[source] !== snapshot) return;
  try {
    await accounts.logout(source);
  } catch {
    toast.error(
      t("settings.platformLogin.toast.logoutFailed", { name: PLATFORM_SHORT_NAME[source] }),
    );
    return;
  }
  toast.success(t("login.logoutDone"));
};
</script>

<template>
  <SPopover v-model:open="popoverOpen" trigger="click" align="end" content-class="w-60">
    <template #trigger>
      <button
        type="button"
        :aria-label="platformName"
        class="app-no-drag inline-flex items-center gap-2 h-10 pl-1 pr-3 lt-sidebar:pr-1 rounded-full bg-on-surface/6 hover:bg-on-surface/10 transition-colors cursor-pointer select-none"
      >
        <span
          class="size-8 rounded-full overflow-hidden bg-on-surface/10 flex items-center justify-center"
        >
          <img
            v-if="profile?.avatarUrl"
            :src="profile.avatarUrl"
            alt="avatar"
            class="size-full object-cover"
            referrerpolicy="no-referrer"
          />
          <IconLucideUserRound v-else class="size-4 text-on-surface-variant" />
        </span>
        <span class="text-sm text-on-surface max-w-[7rem] truncate lt-sidebar:hidden">
          {{ profile?.nickname || platformName }}
        </span>
        <img v-if="profile?.isVip" :src="vipImg" alt="VIP" class="h-4 shrink-0 lt-sidebar:hidden" />
        <IconLucideChevronDown
          :class="[
            'size-3 text-on-surface-variant transition-transform duration-200 lt-sidebar:hidden',
            popoverOpen && 'rotate-180',
          ]"
        />
      </button>
    </template>

    <div class="flex flex-col gap-1">
      <button
        v-for="source in ALL_PLATFORMS"
        :key="source"
        type="button"
        :aria-pressed="source === activeProviderId"
        class="flex items-center gap-2.5 px-2 py-2 rounded-lg text-sm text-on-surface hover:bg-on-surface/8 transition-colors"
        :class="{ 'bg-primary/10 text-primary': source === activeProviderId }"
        @click="accounts.selectPlatform(source)"
      >
        <span
          class="size-7 shrink-0 rounded-full overflow-hidden bg-on-surface/8 flex items-center justify-center"
        >
          <img
            v-if="accounts.getProfile(source)?.avatarUrl"
            :src="accounts.getProfile(source)?.avatarUrl"
            alt=""
            referrerpolicy="no-referrer"
            class="size-full object-cover"
          />
          <IconLucideUserRound v-else class="size-4" />
        </span>
        <span class="font-medium">{{ PLATFORM_SHORT_NAME[source] }}</span>
        <span class="flex-1 truncate text-left text-xs text-on-surface-variant">
          {{
            accounts.getProfile(source)?.nickname ||
            (accounts.getProfile(source) ? t("login.unknownUser") : t("login.signedOut"))
          }}
        </span>
        <IconLucideCheck v-if="activeProviderId === source" class="size-4 shrink-0 text-primary" />
      </button>
    </div>
    <SDivider class="w-full my-2" />
    <div v-if="profile" class="flex flex-col items-center gap-2">
      <span
        class="size-12 rounded-full overflow-hidden bg-on-surface/10 flex items-center justify-center"
      >
        <img
          v-if="profile?.avatarUrl"
          :src="profile.avatarUrl"
          alt="avatar"
          class="size-full object-cover"
          referrerpolicy="no-referrer"
        />
        <IconLucideUserRound v-else class="size-5 text-on-surface-variant" />
      </span>
      <span class="w-full text-sm font-semibold text-on-surface text-center truncate">
        {{ profile?.nickname || t("login.unknownUser") }}
      </span>
      <div v-if="level !== undefined || profile?.isVip" class="flex items-center gap-1.5">
        <span
          v-if="level !== undefined"
          class="shrink-0 inline-flex items-center px-1.5 py-0.5 rounded-full text-[10px] font-semibold leading-none bg-amber-500/15 text-amber-600 dark:text-amber-400 tabular-nums"
        >
          Lv.{{ level }}
        </span>
        <img v-if="profile?.isVip" :src="vipImg" alt="VIP" class="h-4 shrink-0" />
      </div>
      <span
        v-if="profile?.signature"
        class="text-xs text-on-surface-variant text-center line-clamp-2"
      >
        {{ profile.signature }}
      </span>
      <SDivider v-if="stats.length" class="w-full" />
      <!-- 收藏计数 -->
      <div v-if="stats.length" class="w-full flex items-stretch justify-around gap-1">
        <div
          v-for="item in stats"
          :key="item.key"
          :title="item.label"
          class="group flex flex-1 flex-col items-center gap-2 px-2 py-1.5 rounded-lg cursor-pointer transition-colors duration-200 hover:bg-on-surface/8 active:bg-on-surface/12"
          @click="handleStatClick(item.key)"
        >
          <component
            :is="item.icon"
            class="size-4 text-on-surface-variant/70 transition-colors duration-200 group-hover:text-primary"
          />
          <span
            class="text-sm font-semibold text-on-surface tabular-nums leading-none transition-colors duration-200 group-hover:text-primary"
          >
            {{ item.value }}
          </span>
        </div>
      </div>
      <SDivider class="w-full" />
      <SButton variant="secondary" size="small" block @click="handleLogout">
        <template #icon><IconLucideLogOut /></template>
        {{ t("login.logout") }}
      </SButton>
    </div>
    <div v-else-if="qrOptions?.length" class="flex flex-col gap-1">
      <SButton
        v-for="option in qrOptions"
        :key="option.key"
        variant="secondary"
        size="small"
        block
        @click="openLogin(option.key)"
      >
        {{ t(option.labelKey) }}
      </SButton>
    </div>
    <SButton v-else variant="secondary" size="small" block @click="openLogin()">
      {{ t("login.platformTitle", { name: platformName }) }}
    </SButton>
  </SPopover>
  <LoginDialog
    :key="loginTarget"
    v-model:open="loginOpen"
    :platform="loginTarget"
    :qr-key="qrKey"
  />
</template>
