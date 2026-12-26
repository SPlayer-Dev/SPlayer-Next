<script setup lang="ts">
import type { ScannedFolder } from "@shared/types/library";
import { useLibraryStore } from "@/stores/library";
import { useSettingsStore } from "@/stores/settings";
import { toast } from "@/composables/useToast";

defineOptions({ inheritAttrs: false });

const { t } = useI18n();
const settings = useSettingsStore();
const library = useLibraryStore();
const open = ref(false);
const loading = ref(false);
const saving = ref(false);
const search = ref("");
const expanded = ref<string[]>([]);
const folders = shallowRef<ScannedFolder[]>([]);
const hidden = computed(() => new Set(settings.system.library.hiddenFolders));

/** 仅在打开时读取完整目录树，关闭后释放节点 */
watch(open, async (value) => {
  if (!value) {
    folders.value = [];
    search.value = "";
    expanded.value = [];
    return;
  }
  loading.value = true;
  try {
    const result = await window.api.library.getScannedFolders();
    if (!open.value) return;
    if (!result.success || !result.data) throw new Error(result.error);
    folders.value = result.data;
    expanded.value = result.data.map((folder) => folder.path);
  } catch {
    open.value = false;
    toast.error(t("settings.folderVisibility.failed"));
  } finally {
    loading.value = false;
  }
});

const view = computed(() => {
  const query = search.value.trim().toLowerCase();
  const matches: ScannedFolder[] = [];
  const inherited = new Set<string>();
  /** 父目录隐藏只影响显示，子目录的独立设置保持不变 */
  const visit = (nodes: ScannedFolder[], parentHidden: boolean) => {
    for (const node of nodes) {
      if (parentHidden) inherited.add(node.path);
      if (query && node.path.toLowerCase().includes(query)) {
        matches.push({ path: node.path, name: node.path });
      }
      if (node.children) visit(node.children, parentHidden || hidden.value.has(node.path));
    }
  };
  visit(folders.value, false);
  return { items: query ? matches : folders.value, inherited };
});

/** 保存单个目录的可见性并刷新已加载的曲库 */
const toggle = async (path: string, visible: boolean) => {
  if (saving.value) return;
  const next = new Set(hidden.value);
  if (visible) next.delete(path);
  else next.add(path);
  saving.value = true;
  try {
    if (await settings.setSystem("library.hiddenFolders", [...next])) {
      if (library.initialized) await library.refreshTracks();
    }
  } finally {
    saving.value = false;
  }
};
</script>

<template>
  <SButton type="primary" variant="secondary" size="small" @click="open = true">
    {{ t("common.manage") }}
  </SButton>
  <SDialog
    v-model:open="open"
    :title="t('settings.folderVisibility.label')"
    :description="t('settings.folderVisibility.hint')"
    width="540px"
  >
    <SInput v-model="search" clearable :placeholder="t('settings.folderVisibility.search')" />
    <div class="h-[42vh] mt-2">
      <STree
        v-if="view.items.length"
        v-model:expanded="expanded"
        :selectable="false"
        :items="view.items"
        :get-key="(node) => node.path"
      >
        <template #node="{ node, hasChildren, isExpanded }">
          <IconLucideChevronRight
            v-if="hasChildren"
            class="size-4 shrink-0 transition-transform"
            :class="{ 'rotate-90': isExpanded }"
          />
          <span v-else-if="!search.trim()" class="size-4 shrink-0" />
          <IconLucideFolderOpen v-if="isExpanded && hasChildren" class="size-4 shrink-0" />
          <IconLucideFolder v-else class="size-4 shrink-0" />
          <span class="flex-1 truncate text-sm" :title="node.path">{{ node.name }}</span>
          <SSwitch
            :aria-label="node.path"
            :model-value="!view.inherited.has(node.path) && !hidden.has(node.path)"
            :disabled="saving || view.inherited.has(node.path)"
            @click.stop
            @keydown.stop
            @update:model-value="toggle(node.path, $event)"
          />
        </template>
      </STree>
      <div v-else class="h-full flex items-center justify-center text-sm text-on-surface-variant">
        <SLoading v-if="loading" />
        <span v-else>
          {{ t(search.trim() ? "search.noResults" : "settings.folderVisibility.empty") }}
        </span>
      </div>
    </div>
  </SDialog>
</template>
