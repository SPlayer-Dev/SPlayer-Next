<script setup lang="ts">
import type { DownloadProgress, DownloadStatus } from "@shared/types/download";
import { miniTrackKey } from "@shared/utils/miniTrack";

const props = defineProps<{ trackKey: string }>();
const { t } = useI18n();
const progress = shallowRef<DownloadProgress>();
const status = ref<DownloadStatus>();
const percent = computed(() => {
  const current = progress.value;
  if (!current?.total) return 0;
  return Math.min(100, Math.round((current.received * 100) / current.total));
});
let timeout: ReturnType<typeof setTimeout> | undefined;

/** 仅显示本曲的下载，不获取整个下载历史 */
const clear = (): void => {
  clearTimeout(timeout);
  progress.value = undefined;
  status.value = undefined;
};
watch(() => props.trackKey, clear);
const offState = window.api.download.onState((task) => {
  if (miniTrackKey(task.track) !== props.trackKey) return;
  clear();
  status.value = task.status;
  progress.value = { taskId: task.taskId, received: task.received, total: task.total };
  if (task.status !== "queued" && task.status !== "downloading") {
    timeout = setTimeout(clear, 2600);
  }
});
const offProgress = window.api.download.onProgress((data) => {
  if (data.taskId === progress.value?.taskId) progress.value = data;
});
onScopeDispose(() => {
  offState();
  offProgress();
  clear();
});
</script>

<template>
  <Transition name="notice">
    <aside v-if="status" role="status">
      <span
        v-if="status === 'downloading'"
        class="progress"
        :class="{ unknown: !progress?.total }"
        :style="{ width: percent + '%' }"
      />
      <span v-else class="result">
        <IconLucideCheck v-if="status === 'done'" />
        {{ t("download.status." + status) }}
      </span>
    </aside>
  </Transition>
</template>

<style scoped>
aside {
  position: absolute;
  inset: auto 0 0;
  pointer-events: none;
}
.progress {
  display: block;
  height: 3px;
  background: #93fed2;
  transition: width 250ms;
}
.progress.unknown {
  min-width: 35%;
  animation: pending 1.1s ease-in-out infinite alternate;
}
@keyframes pending {
  to {
    transform: translateX(185%);
  }
}
.result {
  position: absolute;
  bottom: 55px;
  right: 8px;
  border-radius: 14px;
  padding: 6px 10px;
  display: flex;
  gap: 5px;
  align-items: center;
  background: #18181dfa;
  font-size: 12px;
}
.compact .result {
  bottom: 5px;
  right: auto;
  left: 8px;
  padding: 3px 6px;
  font-size: 11px;
}
.notice-leave-active {
  transition: opacity 280ms;
}
.notice-leave-to {
  opacity: 0;
}
</style>
