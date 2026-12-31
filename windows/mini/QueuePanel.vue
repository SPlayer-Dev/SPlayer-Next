<script setup lang="ts">
import { MINI_PAGE_SIZE, type MiniQueue } from "@shared/types/miniPlayer";

const { t } = useI18n();
const api = window.api.mini;
const page = shallowRef<MiniQueue>();
const list = ref<HTMLElement>();

/** -1 表示跟随当前项，null 表示停止传输 */
const request = (start: number | null): void => api.command({ type: "page", start });
const unsubscribe = api.onQueue((value) => {
  page.value = value;
});
const reconnect = api.onConnected(() => request(-1));
request(-1);
onScopeDispose(() => {
  reconnect();
  unsubscribe();
  request(null);
});

watch(
  page,
  () => {
    const active = list.value?.querySelector("[aria-current=true]");
    if (active) active.scrollIntoView({ block: "center" });
    else list.value?.scrollTo(0, 0);
  },
  { flush: "post" },
);
</script>

<template>
  <section class="panel list-panel" :aria-label="t('mini.queue')">
    <template v-if="page?.total">
      <nav>
        <button
          :disabled="!page.start"
          :title="t('common.prev')"
          @click="request(page.start - MINI_PAGE_SIZE)"
        >
          <IconLucideChevronLeft />
        </button>
        <button class="locate" :title="t('playlist.locateCurrent')" @click="request(-1)">
          {{ t("mini.queue") }} · {{ page.start + 1 }}–{{ page.start + page.items.length }} /
          {{ page.total }}
        </button>
        <button
          :disabled="page.start + MINI_PAGE_SIZE >= page.total"
          :title="t('common.next')"
          @click="request(page.start + MINI_PAGE_SIZE)"
        >
          <IconLucideChevronRight />
        </button>
      </nav>
      <div ref="list" class="list">
        <button
          v-for="(item, index) in page.items"
          :key="page.start + index"
          class="entry"
          :aria-current="page.start + index === page.current"
          @click="api.command({ type: 'play', key: item.key, index: page.start + index })"
        >
          <img v-if="item.cover" :src="item.cover" alt="" loading="lazy" decoding="async" />
          <IconLucideMusic v-else />
          <span class="labels">
            <strong>{{ item.title }}</strong>
            <span>{{ item.artist || t("playlist.unknownArtist") }}</span>
          </span>
          <IconLucideVolume2 v-if="page.start + index === page.current" />
        </button>
      </div>
    </template>
    <span v-else class="empty">{{ t("playlist.empty") }}</span>
  </section>
</template>

<style scoped>
.list-panel {
  display: flex;
  flex-direction: column;
  padding-inline: 12px;
}
nav {
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin-bottom: 6px;
}
.locate {
  font-size: 12px;
  border-radius: 10px;
  width: auto;
  padding-inline: 10px;
}
.list {
  overflow-y: auto;
  scrollbar-width: thin;
  scrollbar-color: #ffffff40 transparent;
}
.entry {
  display: flex;
  width: 100%;
  height: 56px;
  text-align: left;
  border-radius: 10px;
  gap: 12px;
  padding: 6px 12px;
}
.entry[aria-current="true"] {
  background: #ffffff21;
}
.entry img,
.entry > svg:first-child {
  width: 38px;
  height: 38px;
  border-radius: 5px;
}
.entry > svg:first-child {
  padding: 10px;
  background: #ffffff14;
}
.entry strong {
  font-size: 14px;
}
.entry .labels span {
  font-size: 12px;
}
</style>
