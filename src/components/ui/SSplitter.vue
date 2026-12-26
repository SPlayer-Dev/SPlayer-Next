<script setup lang="ts">
const props = withDefaults(
  defineProps<{
    /** 分栏排列方向 */
    direction?: "horizontal" | "vertical";
    /** 起始面板默认尺寸（px），在绑定值无效或双击把手重置时使用 */
    defaultSize?: number;
    /** 起始面板最小尺寸（px） */
    minSize?: number;
    /** 起始面板最大尺寸（px） */
    maxSize?: number;
    /** 尾部面板占分栏容器的最小百分比（0-100） */
    endMinPercent?: number;
    /** 键盘方向键单步调整量（px） */
    step?: number;
    /** 拖拽把手的无障碍名称 */
    handleLabel?: string;
    /** 是否禁用调整 */
    disabled?: boolean;
  }>(),
  {
    direction: "horizontal",
    defaultSize: 256,
    minSize: 0,
    maxSize: Number.POSITIVE_INFINITY,
    endMinPercent: 0,
    step: 16,
    handleLabel: "",
    disabled: false,
  },
);

defineSlots<{
  /** 起始面板（左侧或顶部） */
  start(): unknown;
  /** 尾部面板（右侧或底部） */
  end(): unknown;
}>();

/** 起始面板尺寸（px），拖拽结束后统一写回 */
const size = defineModel<number | null>({ default: null });

const rootRef = useTemplateRef<HTMLElement>("rootRef");
const startPaneRef = useTemplateRef<HTMLElement>("startPaneRef");

const isHorizontal = computed(() => props.direction === "horizontal");
const safeMinSize = computed(() => Math.max(0, props.minSize));
const safeEndMin = computed(() => Math.min(100, Math.max(0, props.endMinPercent)));

/** 规范化后的起始面板尺寸 */
const resolvedSize = computed(() =>
  typeof size.value === "number" && Number.isFinite(size.value) ? size.value : props.defaultSize,
);

/** 通过 CSS 变量把尺寸和窗口缩放约束交给浏览器原生布局 */
const containerStyle = computed(() => ({
  "--s-splitter-size": `${resolvedSize.value}px`,
  "--s-splitter-min": `${safeMinSize.value}px`,
  "--s-splitter-max": Number.isFinite(props.maxSize) ? `${props.maxSize}px` : "100%",
  "--s-splitter-end-min": `${safeEndMin.value}%`,
}));

interface DragState {
  pointerId: number;
  handle: HTMLElement;
  startPos: number;
  initialSize: number;
  min: number;
  max: number;
  sign: number;
  pendingSize: number;
  appliedSize: number;
}

let drag: DragState | null = null;
let rafId = 0;

/** 将数值限制在 [min, max] 范围内 */
const clamp = (value: number, min: number, max: number): number =>
  Math.min(max, Math.max(min, value));

/** 计算起始面板在当前容器尺寸下的允许范围 */
const getBounds = (): { min: number; max: number } => {
  const rect = rootRef.value?.getBoundingClientRect();
  const total = rect ? (isHorizontal.value ? rect.width : rect.height) : 0;
  const maxByEnd = total > 0 ? total * (1 - safeEndMin.value / 100) : props.maxSize;
  const max = Math.min(props.maxSize, maxByEnd);
  return { min: Math.min(safeMinSize.value, max), max };
};

/** 水平 RTL 布局下反转增减方向 */
const getDeltaSign = (el: HTMLElement): number =>
  isHorizontal.value && getComputedStyle(el).direction === "rtl" ? -1 : 1;

/** 读取起始面板当前实际渲染尺寸 */
const getRenderedSize = (): number => {
  const rect = startPaneRef.value?.getBoundingClientRect();
  const measured = rect ? (isHorizontal.value ? rect.width : rect.height) : 0;
  return measured > 0 ? measured : resolvedSize.value;
};

/** 在动画帧中直接更新 CSS 变量，避免拖拽期间触发 Vue 重渲染 */
const flushDragSize = (): void => {
  rafId = 0;
  if (!drag || !rootRef.value) return;
  const next = Math.round(drag.pendingSize);
  if (next === drag.appliedSize) return;
  drag.appliedSize = next;
  rootRef.value.style.setProperty("--s-splitter-size", `${next}px`);
};

/** 按下把手开始拖拽并捕获主指针 */
const onPointerDown = (event: PointerEvent): void => {
  if (props.disabled || !event.isPrimary || event.button !== 0 || drag || !rootRef.value) return;
  const handle = event.currentTarget as HTMLElement;
  handle.setPointerCapture(event.pointerId);
  event.preventDefault();

  const initialSize = getRenderedSize();
  const { min, max } = getBounds();
  drag = {
    pointerId: event.pointerId,
    handle,
    startPos: isHorizontal.value ? event.clientX : event.clientY,
    initialSize,
    min,
    max,
    sign: getDeltaSign(rootRef.value),
    pendingSize: initialSize,
    appliedSize: Math.round(initialSize),
  };
  rootRef.value.dataset.dragging = "";
};

/** 拖拽移动时合并到下一动画帧更新 */
const onPointerMove = (event: PointerEvent): void => {
  if (!drag || event.pointerId !== drag.pointerId) return;
  if ((event.buttons & 1) === 0) {
    finishDrag(event);
    return;
  }

  const pos = isHorizontal.value ? event.clientX : event.clientY;
  drag.pendingSize = clamp(
    drag.initialSize + (pos - drag.startPos) * drag.sign,
    drag.min,
    drag.max,
  );
  if (!rafId) rafId = requestAnimationFrame(flushDragSize);
};

/** 结束拖拽并写回最终尺寸 */
const finishDrag = (event?: PointerEvent): void => {
  if (!drag || (event && event.pointerId !== drag.pointerId)) return;
  if (rafId) {
    cancelAnimationFrame(rafId);
    rafId = 0;
  }

  const { handle, pointerId, initialSize, pendingSize } = drag;
  drag = null;
  if (handle.hasPointerCapture(pointerId)) handle.releasePointerCapture(pointerId);
  if (rootRef.value) delete rootRef.value.dataset.dragging;

  const finalSize = Math.round(pendingSize);
  const changed = finalSize !== Math.round(initialSize);
  rootRef.value?.style.setProperty(
    "--s-splitter-size",
    `${changed ? finalSize : resolvedSize.value}px`,
  );
  if (changed) size.value = finalSize;
};

/** 键盘方向键与 Home / End 调整尺寸 */
const onKeyDown = (event: KeyboardEvent): void => {
  if (props.disabled || !rootRef.value) return;
  const increaseKey = isHorizontal.value ? "ArrowRight" : "ArrowDown";
  const decreaseKey = isHorizontal.value ? "ArrowLeft" : "ArrowUp";
  const { min, max } = getBounds();

  let target: number;
  if (event.key === "Home") target = min;
  else if (event.key === "End") target = max;
  else if (event.key === increaseKey || event.key === decreaseKey) {
    const delta =
      (event.key === increaseKey ? props.step : -props.step) * getDeltaSign(rootRef.value);
    target = clamp(getRenderedSize() + delta, min, max);
  } else return;

  event.preventDefault();
  const next = Math.round(target);
  if (next !== resolvedSize.value) size.value = next;
};

/** 双击把手恢复默认尺寸 */
const onDoubleClick = (): void => {
  if (props.disabled) return;
  const { min, max } = getBounds();
  size.value = Math.round(clamp(props.defaultSize, min, max));
};

useEventListener("blur", () => finishDrag());
onDeactivated(() => finishDrag());
onBeforeUnmount(() => finishDrag());
</script>

<template>
  <div
    ref="rootRef"
    class="s-splitter flex size-full overflow-hidden"
    :class="isHorizontal ? 'flex-row' : 'flex-col'"
    :data-orientation="direction"
    :style="containerStyle"
  >
    <div ref="startPaneRef" class="s-splitter-pane s-splitter-start flex-none overflow-hidden">
      <slot name="start" />
    </div>
    <div
      role="separator"
      class="s-splitter-handle relative z-1 flex-none flex items-center justify-center outline-none touch-none select-none"
      :tabindex="disabled ? -1 : 0"
      :aria-orientation="isHorizontal ? 'vertical' : 'horizontal'"
      :aria-label="handleLabel || undefined"
      :aria-disabled="disabled || undefined"
      :aria-valuemin="minSize"
      :aria-valuemax="Number.isFinite(maxSize) ? maxSize : undefined"
      :aria-valuenow="resolvedSize"
      @pointerdown="onPointerDown"
      @pointermove="onPointerMove"
      @pointerup="finishDrag"
      @pointercancel="finishDrag"
      @lostpointercapture="finishDrag"
      @keydown="onKeyDown"
      @dblclick="onDoubleClick"
    />
    <div class="s-splitter-pane flex-1 min-w-0 min-h-0 overflow-hidden">
      <slot name="end" />
    </div>
  </div>
</template>

<style scoped>
.s-splitter-start {
  --s-splitter-bound: min(var(--s-splitter-max), calc(100% - var(--s-splitter-end-min)));
  --s-splitter-clamped: clamp(
    min(var(--s-splitter-min), var(--s-splitter-bound)),
    var(--s-splitter-size),
    var(--s-splitter-bound)
  );
}

.s-splitter-handle {
  &::after {
    content: "";
    border-radius: 9999px;
    background-color: rgb(var(--s-primary) / 0);
    transition: background-color 150ms ease;
  }

  &:not([aria-disabled="true"]):hover::after {
    background-color: rgb(var(--s-primary) / 0.4);
  }

  &:focus-visible::after {
    background-color: rgb(var(--s-primary));
  }

  &[aria-disabled="true"] {
    pointer-events: none;
  }
}

.s-splitter[data-orientation="horizontal"] {
  > .s-splitter-start {
    width: var(--s-splitter-clamped);
  }

  /* 热区覆盖尾部面板边缘，避免占用有效布局宽度 */
  > .s-splitter-handle {
    width: 12px;
    margin-inline-end: -12px;
    cursor: col-resize;

    &::after {
      width: 3px;
      height: 32px;
    }
  }
}

.s-splitter[data-orientation="vertical"] {
  > .s-splitter-start {
    height: var(--s-splitter-clamped);
  }

  > .s-splitter-handle {
    height: 12px;
    margin-block-end: -12px;
    cursor: row-resize;

    &::after {
      width: 32px;
      height: 3px;
    }
  }
}

.s-splitter[data-dragging] {
  user-select: none;
  cursor: col-resize;

  &[data-orientation="vertical"] {
    cursor: row-resize;
  }

  > .s-splitter-pane {
    pointer-events: none;
  }

  > .s-splitter-handle::after {
    background-color: rgb(var(--s-primary));
  }
}
</style>
