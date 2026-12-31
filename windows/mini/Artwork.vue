<script setup lang="ts">
const props = defineProps<{ src?: string }>();
const image = ref("");

watch(
  () => props.src,
  async (src, _, onCleanup) => {
    let current = true;
    onCleanup(() => {
      current = false;
    });
    if (!src) {
      image.value = "";
      return;
    }
    const next = new Image();
    next.decoding = "async";
    next.src = src;
    try {
      await next.decode();
      if (current) image.value = src;
    } catch {
      if (current) image.value = "";
    }
  },
  { immediate: true },
);
</script>

<template>
  <div class="artwork">
    <IconLucideMusic v-if="!image" />
    <Transition name="cover">
      <img v-if="image" :key="image" :src="image" decoding="async" alt="" draggable="false" />
    </Transition>
  </div>
</template>

<style scoped>
.artwork {
  position: relative;
  display: grid;
  place-items: center;
  width: 100%;
  height: 100%;
  overflow: hidden;
  background: radial-gradient(ellipse at 12% 0%, var(--tint), var(--base));
}
.artwork svg {
  width: 38%;
  height: 38%;
  opacity: 0.5;
}
img {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  object-fit: cover;
}
.cover-enter-active,
.cover-leave-active {
  transition: opacity 360ms;
}
.cover-enter-from,
.cover-leave-to {
  opacity: 0;
}
</style>
