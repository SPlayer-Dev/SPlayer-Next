<script setup lang="ts">
import { useLibraryStore } from "@/stores/library";

defineOptions({ inheritAttrs: false });
defineProps<{ showTrigger?: boolean }>();
const open = defineModel<boolean>("open", { default: false });
const { t } = useI18n();
const libraryStore = useLibraryStore();
</script>

<template>
  <SButton v-if="showTrigger" type="primary" variant="secondary" size="small" @click="open = true">
    {{ t("common.manage") }}
  </SButton>
  <SDialog
    v-model:open="open"
    :title="t('library.folders')"
    :description="t('library.foldersDescription')"
    width="480px"
  >
    <FolderManager @added="libraryStore.startScan(false)" />
  </SDialog>
</template>
