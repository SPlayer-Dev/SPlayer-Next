<script setup lang="ts">
import { useSettingsStore } from "@/stores/settings";
import { useTogetherStore } from "@/stores/together";

const settings = useSettingsStore();
const together = useTogetherStore();

watchEffect(() => {
  document.documentElement.toggleAttribute("data-reduced-motion", settings.reducedMotion);
  const v = settings.appearance.fontFamily;
  const root = document.documentElement.style;
  if (v) root.setProperty("--user-font", `${v}, var(--app-font)`);
  else root.removeProperty("--user-font");
});
</script>

<template>
  <AppBackground />
  <RouterView />
  <TogetherDialog v-model:open="together.dialogOpen" />
</template>
