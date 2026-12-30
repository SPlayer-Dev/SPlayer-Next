<script setup lang="ts">
import { getPlatformName, platformAdapters, isPlatform } from "@/services/platform";
import type { DropdownMenuItem } from "@/components/ui/SDropdownMenu.vue";
import type { Platform } from "@splayer/sdk";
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
const level = computed(() =>
  activeProviderId.value ? accounts.snapshots[activeProviderId.value]?.level : undefined,
);
const loginTarget = ref<Platform>();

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

const qrKey = ref<string>();
const loginItems = computed<DropdownMenuItem[]>(() =>
  platformAdapters.value
    .filter(
      (p) =>
        p.has("auth", "qrCreate") ||
        p.has("auth", "login") ||
        p.has("auth", "web") ||
        accounts.getProfile(p.id),
    )
    .map(({ id: platform, name, auth }) => {
      const item: DropdownMenuItem = { key: platform, label: name };
      if (accounts.getProfile(platform)) return item;

      if ((auth?.qrMethods?.length ?? 0) > 1)
        item.children = auth?.qrMethods?.map((option) => ({
          key: platform + ":" + option.key,
          label: option.label,
        }));
      return item;
    }),
);

/** 已登录的平台直接使用，其他平台按所选方式打开登录弹窗 */
const selectLogin = (key: string): void => {
  const [platform, method] = key.split(":");
  if (!isPlatform(platform)) return;
  popoverOpen.value = false;
  if (accounts.getProfile(platform)) {
    accounts.selectPlatform(platform);
    return;
  }
  loginTarget.value = platform;
  qrKey.value = method;
  loginOpen.value = true;
};

/** 取消登录时保留原平台 */
const updateLoginOpen = (open: boolean): void => {
  loginOpen.value = open;
  if (!open && loginTarget.value && accounts.getProfile(loginTarget.value))
    accounts.selectPlatform(loginTarget.value);
};

/** 按当前浏览平台进入收藏分类 */
const handleStatClick = (key: "playlist" | "album" | "artist"): void => {
  popoverOpen.value = false;
  router.push({ path: "/favorites", query: { tab: key } });
};

/** 仅退出弹窗确认时的账号 */
const handleLogout = async (): Promise<void> => {
  const source = activeProviderId.value;
  if (!source) return;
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
    toast.error(t("settings.platformLogin.toast.logoutFailed", { name: getPlatformName(source) }));
    return;
  }
  toast.success(t("login.logoutDone"));
};
</script>

<template>
  <SPopover
    v-if="activeProviderId && profile"
    v-model:open="popoverOpen"
    trigger="click"
    align="end"
    content-class="w-40"
  >
    <template #trigger>
      <div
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
          {{ profile?.nickname || t("login.unknownUser") }}
        </span>
        <img v-if="profile.isVip" :src="vipImg" alt="VIP" class="h-4 shrink-0 lt-sidebar:hidden" />
        <IconLucideChevronDown
          :class="[
            'size-3 text-on-surface-variant transition-transform duration-200 lt-sidebar:hidden',
            popoverOpen && 'rotate-180',
          ]"
        />
      </div>
    </template>

    <div class="flex flex-col items-center gap-2">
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
      <div v-if="level !== undefined || profile.isVip" class="flex items-center gap-1.5">
        <span
          v-if="level !== undefined"
          class="shrink-0 inline-flex items-center px-1.5 py-0.5 rounded-full text-[10px] font-semibold leading-none bg-amber-500/15 text-amber-600 dark:text-amber-400 tabular-nums"
        >
          Lv.{{ level }}
        </span>
        <img v-if="profile.isVip" :src="vipImg" alt="VIP" class="h-4 shrink-0" />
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
      <AccountCheckInButton :key="activeProviderId" :platform="activeProviderId" block />
      <div class="grid grid-cols-2 gap-2 w-full">
        <SDropdownMenu
          :items="loginItems"
          :selected-key="activeProviderId"
          side="left"
          align="end"
          :side-offset="16"
          @select="selectLogin"
        >
          <template #trigger>
            <SButton
              variant="secondary"
              size="small"
              block
              :title="t('login.switchPlatform')"
              :aria-label="t('login.switchPlatform')"
            >
              <template #icon><IconLucideArrowLeftRight /></template>
            </SButton>
          </template>
        </SDropdownMenu>
        <SButton
          variant="secondary"
          size="small"
          block
          :title="t('login.logout')"
          :aria-label="t('login.logout')"
          @click="handleLogout"
        >
          <template #icon><IconLucideLogOut /></template>
        </SButton>
      </div>
    </div>
  </SPopover>

  <SDropdownMenu
    v-else-if="loginItems.length"
    :items="loginItems"
    align="end"
    @select="selectLogin"
  >
    <template #trigger>
      <SButton class="app-no-drag" variant="tertiary" :size="40" circle>
        <template #icon><IconLucideUserRound /></template>
      </SButton>
    </template>
  </SDropdownMenu>

  <LoginDialog
    v-if="loginTarget"
    :key="loginTarget"
    :open="loginOpen"
    :platform="loginTarget"
    :qr-key="qrKey"
    @update:open="updateLoginOpen"
  />
</template>
