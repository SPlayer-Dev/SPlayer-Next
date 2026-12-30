<script setup lang="ts">
import { getPlatformName } from "@/services/platform";
import { useAccountStore } from "@/stores/account";

const { t } = useI18n();
const accounts = useAccountStore();
</script>

<template>
  <div
    class="flex flex-1 h-full flex-col items-center justify-center gap-3 text-sm text-on-surface-variant/70"
  >
    <IconLucideMusic class="size-10 opacity-40" />
    <slot>
      {{
        accounts.activeProviderId
          ? t("login.unavailable", { name: getPlatformName(accounts.activeProviderId) })
          : t("login.noPlatform")
      }}
    </slot>
  </div>
</template>
