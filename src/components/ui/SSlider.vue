<script setup lang="ts">
export interface SSliderProps {
  /** 当前值 */
  modelValue?: number;
  /** 最小值 */
  min?: number;
  /** 最大值 */
  max?: number;
  /** 步进值 */
  step?: number;
  /** 是否禁用 */
  disabled?: boolean;
  /** 始终显示拖拽点 */
  alwaysShowThumb?: boolean;
  /** 是否在拖拽点 hover/拖拽时显示 pop 弹窗 */
  showPopover?: boolean;
  /** pop 弹窗位置 */
  popoverSide?: "top" | "bottom" | "left" | "right";
  /** pop 弹窗偏移（px） */
  popoverOffset?: number;
  /** 轨道粗细（px） */
  trackHeight?: number;
  /** 拖拽点大小（px） */
  thumbSize?: number;
  /** 悬停或拖拽时展开到的轨道粗细（px） */
  hoverTrackHeight?: number;
  /** 完全隐藏拖拽点 */
  hideThumb?: boolean;
  /** 刻度标记：{ 值: 标签 } */
  marks?: Record<number, string>;
  /** 在水平轨道上显示 marks 对应的刻度点 */
  dots?: boolean;
  /** 滑块的无障碍名称，提供后可用键盘操作 */
  ariaLabel?: string;
  /** 垂直方向 */
  vertical?: boolean;
  /** 中心填充 */
  centerFill?: boolean;
  /** 封面主题模式 */
  cover?: boolean;
  /** 过渡发光模式 */
  glow?: boolean;
}

const props = withDefaults(defineProps<SSliderProps>(), {
  modelValue: 0,
  min: 0,
  max: 100,
  step: 1,
  disabled: false,
  alwaysShowThumb: true,
  showPopover: true,
  popoverSide: "top",
  popoverOffset: 8,
  trackHeight: 4,
  thumbSize: 14,
  hoverTrackHeight: undefined,
  hideThumb: false,
  marks: undefined,
  vertical: false,
  centerFill: false,
  cover: false,
  glow: false,
});

const emit = defineEmits<{
  "update:modelValue": [value: number];
  /** 值改变（拖拽中也会触发） */
  change: [value: number];
  /** 拖拽开始 */
  dragStart: [value: number];
  /** 拖拽结束 */
  dragEnd: [value: number];
}>();

const slots = defineSlots<{
  /** 自定义 popover 内容，参数为当前值 */
  popover?(props: { value: number }): unknown;
}>();

interface PopoverShiftOptions {
  anchorX: number;
  contentWidth: number;
  viewportWidth: number;
  padding: number;
}

/** 计算水平 popover 为留在视口内需要偏移的距离 */
const computePopoverShift = ({
  anchorX,
  contentWidth,
  viewportWidth,
  padding,
}: PopoverShiftOptions): number => {
  const left = anchorX - contentWidth / 2;
  const right = anchorX + contentWidth / 2;
  const minLeft = padding;
  const maxRight = viewportWidth - padding;

  if (left < minLeft) return minLeft - left;
  if (right > maxRight) return maxRight - right;
  return 0;
};

/** 轨道 DOM 引用 */
const trackRef = ref<HTMLElement>();
/** 滑块根节点 DOM 引用 */
const sliderRef = ref<HTMLElement>();
/** popover 内容 DOM 引用 */
const popoverContentRef = ref<HTMLElement>();
/** 是否正在拖拽 */
const isDragging = ref(false);
/** 鼠标是否悬停在整个滑块上 */
const isHovering = ref(false);
/** 鼠标是否悬停在拖拽点上 */
const isThumbHovering = ref(false);
/** 拖拽过程中的临时值（松手前不同步给父组件） */
const dragValue = ref(props.modelValue);
/** popover 为避免贴边溢出的水平修正量 */
const popoverShift = ref(0);
let popoverFrame = 0;

/** 外部 modelValue 变化时同步到内部（拖拽中忽略，避免冲突） */
watch(
  () => props.modelValue,
  (val) => {
    if (!isDragging.value) dragValue.value = val;
  },
);

/** 当前显示值 */
const displayValue = computed(() => (isDragging.value ? dragValue.value : props.modelValue));

/** 进度比例（0~1，便于派生多种几何） */
const progressRatio = computed(() => {
  const range = props.max - props.min;
  if (range <= 0) return 0;
  return Math.max(0, Math.min(1, (displayValue.value - props.min) / range));
});

/** 进度百分比字符串 */
const progressPercent = computed(() => `${Math.round(progressRatio.value * 10000) / 100}%`);

/** 水平 popover 锚点在滑块内的位置 */
const popoverAnchorOffset = (width: number): number => {
  const min = 24;
  const max = Math.max(min, width - min);
  return Math.max(min, Math.min(progressRatio.value * width, max));
};

/** 中心填充模式下的填充几何（百分比） */
const centerFillStyle = computed(() => {
  const center = 0.5;
  const ratio = progressRatio.value;
  if (ratio >= center) {
    const len = (ratio - center) * 100;
    return { start: "50%", length: `${len}%` };
  }
  const len = (center - ratio) * 100;
  return { start: `${50 - len}%`, length: `${len}%` };
});

/** 拖拽点是否可见（始终显示 / hover / 拖拽中） */
const thumbVisible = computed(
  () =>
    !props.hideThumb &&
    (props.alwaysShowThumb || isHovering.value || isDragging.value) &&
    !props.glow,
);

/** 当前轨道粗细，悬停或拖拽时展开 */
const currentTrackSize = computed(() => {
  const expanded = props.hoverTrackHeight && (isHovering.value || isDragging.value);
  return `${expanded ? props.hoverTrackHeight : props.trackHeight}px`;
});

/** 触摸区域粗细，需容纳拖拽点与展开后的轨道 */
const hitboxSize = computed(() => `${Math.max(props.thumbSize, props.hoverTrackHeight ?? 0)}px`);

/** 将值转换为轨道上的百分比位置 */
const toPercent = (value: number): number => ((value - props.min) / (props.max - props.min)) * 100;

/** 点击刻度标记，将值设置到对应位置 */
const onMarkClick = (value: number): void => {
  if (props.disabled) return;
  dragValue.value = value;
  emit("change", value);
  emit("update:modelValue", value);
};

/**
 * 按步进微调当前值，Home 和 End 可直接到达两端
 * @param event - 聚焦在有无障碍名称的滑块上的键盘事件
 */
const onKeydown = (event: KeyboardEvent): void => {
  if (!props.ariaLabel || props.disabled || event.altKey || event.ctrlKey || event.metaKey) return;
  const current = displayValue.value;
  const targets: Record<string, number> = {
    ArrowLeft: current - props.step,
    ArrowDown: current - props.step,
    ArrowRight: current + props.step,
    ArrowUp: current + props.step,
    Home: props.min,
    End: props.max,
  };
  if (!Object.hasOwn(targets, event.key)) return;
  event.preventDefault();
  event.stopPropagation();
  const value = Math.max(
    props.min,
    Math.min(props.max, Number(targets[event.key].toFixed(stepDecimals.value))),
  );
  if (value === current) return;
  onMarkClick(value);
  emit("dragEnd", value);
};

/** popover 是否可见（拖拽点 hover 或拖拽中） */
const popoverVisible = computed(
  () => props.showPopover && !!slots.popover && (isThumbHovering.value || isDragging.value),
);

/** 更新 popover 边缘避让偏移 */
const updatePopoverShift = (): void => {
  if (props.vertical || !popoverVisible.value) {
    popoverShift.value = 0;
    return;
  }

  if (popoverFrame) cancelAnimationFrame(popoverFrame);
  popoverFrame = requestAnimationFrame(() => {
    popoverFrame = 0;
    const slider = sliderRef.value;
    const content = popoverContentRef.value;
    if (!slider || !content) return;

    const rect = slider.getBoundingClientRect();
    popoverShift.value = computePopoverShift({
      anchorX: rect.left + popoverAnchorOffset(rect.width),
      contentWidth: content.offsetWidth,
      viewportWidth: window.innerWidth,
      padding: 8,
    });
  });
};

watch([popoverVisible, displayValue], updatePopoverShift, { flush: "post" });

onBeforeUnmount(() => {
  if (popoverFrame) cancelAnimationFrame(popoverFrame);
});

/** step 的小数位数 */
const stepDecimals = computed(() => {
  const str = String(props.step);
  const dot = str.indexOf(".");
  return dot < 0 ? 0 : str.length - dot - 1;
});

/** 根据鼠标/触摸位置计算对应的 step 对齐值 */
const calcValueFromEvent = (e: MouseEvent | TouchEvent): number => {
  const rect = trackRef.value?.getBoundingClientRect();
  if (!rect) return props.min;
  const clientX = "touches" in e ? e.touches[0].clientX : e.clientX;
  const clientY = "touches" in e ? e.touches[0].clientY : e.clientY;
  const ratio = props.vertical
    ? Math.max(0, Math.min(1, 1 - (clientY - rect.top) / rect.height))
    : Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
  const rawValue = props.min + ratio * (props.max - props.min);
  const stepped = Math.round((rawValue - props.min) / props.step) * props.step + props.min;
  return Math.max(props.min, Math.min(props.max, parseFloat(stepped.toFixed(stepDecimals.value))));
};

/**
 * 在轨道按下时更新数值，将键盘焦点保留在可操作的滑块上
 * @param e - 指针按下事件
 */
const onPointerDown = (e: PointerEvent): void => {
  if (props.disabled) return;
  e.preventDefault();
  if (props.ariaLabel) sliderRef.value?.focus({ preventScroll: true });
  (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  isDragging.value = true;
  const value = calcValueFromEvent(e);
  dragValue.value = value;
  emit("change", value);
  emit("dragStart", value);
};

/**
 * 经过新的步进位置时才通知正在拖拽的调用方
 * @param e - 拖动指针事件
 */
const onPointerMove = (e: PointerEvent): void => {
  if (!isDragging.value || props.disabled) return;
  const value = calcValueFromEvent(e);
  if (value === dragValue.value) return;
  dragValue.value = value;
  emit("change", value);
};

/** 松手：结束拖拽，同步最终值给父组件 */
const onPointerUp = (): void => {
  if (!isDragging.value) return;
  isDragging.value = false;
  emit("update:modelValue", dragValue.value);
  emit("dragEnd", dragValue.value);
};
</script>

<template>
  <div
    ref="sliderRef"
    class="s-slider relative select-none"
    :role="ariaLabel ? 'slider' : undefined"
    :tabindex="ariaLabel && !disabled ? 0 : undefined"
    :aria-label="ariaLabel"
    :aria-valuemin="ariaLabel ? min : undefined"
    :aria-valuemax="ariaLabel ? max : undefined"
    :aria-valuenow="ariaLabel ? displayValue : undefined"
    :aria-orientation="ariaLabel ? (vertical ? 'vertical' : 'horizontal') : undefined"
    :aria-disabled="ariaLabel ? disabled : undefined"
    :class="[
      disabled ? 'opacity-40 cursor-not-allowed' : 'cursor-pointer',
      vertical ? 'flex flex-col items-center h-full' : '',
      glow ? 's-slider--glow' : '',
      cover ? 's-slider--cover' : '',
    ]"
    :style="{
      '--s-slider-progress': progressPercent,
      '--s-slider-thumb-half': `${thumbSize / 2}px`,
    }"
    @mouseenter="isHovering = true"
    @mouseleave="isHovering = false"
    @keydown="onKeydown"
  >
    <!-- 触摸/拖拽区域：水平 -->
    <div
      v-if="!vertical"
      ref="trackRef"
      class="s-slider-hitbox relative flex items-center"
      :style="{ height: hitboxSize }"
      @pointerdown="onPointerDown"
      @pointermove="onPointerMove"
      @pointerup="onPointerUp"
      @pointercancel="onPointerUp"
    >
      <div
        class="s-slider-track absolute left-0 right-0 rounded-full transition-[height] duration-280 ease-out"
        :class="cover ? 'bg-cover/25' : 'bg-on-surface/12'"
        :style="{ height: currentTrackSize }"
      />
      <!-- 中心刻度线（仅 centerFill 模式） -->
      <div
        v-if="centerFill && !dots"
        class="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-0.5 rounded-full bg-on-surface/20"
        :style="{ height: `${trackHeight + 6}px` }"
      />
      <!-- 填充 -->
      <div class="s-slider-fill-glow absolute inset-0 flex items-center pointer-events-none">
        <div
          class="s-slider-fill absolute rounded-full transition-[height] duration-280 ease-out"
          :class="cover ? 'bg-cover/100' : 'bg-primary'"
          :style="
            centerFill
              ? {
                  height: currentTrackSize,
                  left: centerFillStyle.start,
                  width: centerFillStyle.length,
                }
              : {
                  height: currentTrackSize,
                  left: '0',
                  width: '100%',
                  clipPath: 'inset(0 calc(100% - var(--s-slider-progress)) 0 0)',
                }
          "
        />
      </div>
      <template v-if="dots">
        <span
          v-for="(_, key) in marks"
          :key="key"
          aria-hidden="true"
          class="pointer-events-none absolute size-1.5 rounded-full -translate-x-1/2 bg-surface-bright border border-solid border-on-surface-variant/55"
          :style="{ left: `clamp(0.1875rem, ${toPercent(Number(key))}%, calc(100% - 0.1875rem))` }"
        />
      </template>
      <div
        class="s-slider-thumb absolute rounded-full shadow-sm transition-[transform,opacity] duration-150"
        :class="[
          thumbVisible ? 'scale-100 opacity-100' : 'scale-0 opacity-0',
          cover ? 'bg-cover/100' : 'bg-primary',
        ]"
        :style="{
          width: `${thumbSize}px`,
          height: `${thumbSize}px`,
          left: 'clamp(calc(var(--s-slider-thumb-half) - 2px), var(--s-slider-progress), calc(100% - var(--s-slider-thumb-half) + 2px))',
          translate: '-50% 0',
        }"
        @mouseenter="isThumbHovering = true"
        @mouseleave="isThumbHovering = false"
      />
    </div>

    <!-- 触摸/拖拽区域：垂直 -->
    <div
      v-else
      ref="trackRef"
      class="s-slider-hitbox relative flex justify-center h-full touch-none"
      :style="{ width: hitboxSize }"
      @pointerdown="onPointerDown"
      @pointermove="onPointerMove"
      @pointerup="onPointerUp"
      @pointercancel="onPointerUp"
    >
      <div
        class="s-slider-track absolute top-0 bottom-0 rounded-full transition-[width] duration-280 ease-out"
        :class="cover ? 'bg-cover/25' : 'bg-on-surface/12'"
        :style="{ width: currentTrackSize }"
      />
      <!-- 中心刻度线（仅 centerFill 模式） -->
      <div
        v-if="centerFill"
        class="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 h-0.5 rounded-full bg-on-surface/20"
        :style="{ width: `${trackHeight + 6}px` }"
      />
      <!-- 填充 -->
      <div class="s-slider-fill-glow absolute inset-0 flex justify-center pointer-events-none">
        <div
          class="s-slider-fill absolute rounded-full transition-[width] duration-280 ease-out"
          :class="cover ? 'bg-cover/100' : 'bg-primary'"
          :style="
            centerFill
              ? {
                  width: currentTrackSize,
                  bottom: centerFillStyle.start,
                  height: centerFillStyle.length,
                }
              : {
                  width: currentTrackSize,
                  bottom: '0',
                  height: '100%',
                  clipPath: 'inset(calc(100% - var(--s-slider-progress)) 0 0 0)',
                }
          "
        />
      </div>
      <div
        class="s-slider-thumb absolute rounded-full shadow-sm transition-[transform,opacity] duration-150"
        :class="[
          thumbVisible ? 'scale-100 opacity-100' : 'scale-0 opacity-0',
          cover ? 'bg-cover/100' : 'bg-primary',
        ]"
        :style="{
          width: `${thumbSize}px`,
          height: `${thumbSize}px`,
          bottom:
            'clamp(calc(var(--s-slider-thumb-half) - 2px), var(--s-slider-progress), calc(100% - var(--s-slider-thumb-half) + 2px))',
          translate: '0 50%',
        }"
        @mouseenter="isThumbHovering = true"
        @mouseleave="isThumbHovering = false"
      />
    </div>

    <!-- 刻度标记（仅水平） -->
    <div v-if="marks && !vertical" class="relative w-full mt-1.5" :style="{ height: '18px' }">
      <span
        v-for="(label, key) in marks"
        :key="key"
        class="absolute text-xs leading-none select-none whitespace-nowrap cursor-pointer transition-colors"
        :class="
          dots
            ? 'text-on-surface-variant hover:text-primary'
            : 'text-on-surface-variant/50 hover:text-on-surface-variant/80'
        "
        :style="{
          left: `${toPercent(Number(key))}%`,
          translate:
            toPercent(Number(key)) <= 0
              ? '0 0'
              : toPercent(Number(key)) >= 100
                ? '-100% 0'
                : '-50% 0',
        }"
        @click="onMarkClick(Number(key))"
      >
        {{ label }}
      </span>
    </div>

    <!-- Popover -->
    <div
      v-if="showPopover && slots.popover && !vertical"
      class="s-slider-popover absolute pointer-events-none transition-opacity duration-200 ease-out z-20"
      :class="[
        popoverSide === 'top' ? 'bottom-full' : 'top-full',
        popoverVisible ? 'opacity-100' : 'opacity-0',
      ]"
      :style="{
        left: 'clamp(24px, var(--s-slider-progress), calc(100% - 24px))',
        translate: `calc(-50% + ${popoverShift}px) 0`,
        [popoverSide === 'top' ? 'marginBottom' : 'marginTop']: `${popoverOffset}px`,
      }"
    >
      <div
        ref="popoverContentRef"
        class="s-slider-popover-content rounded-lg px-2 py-1 text-xs font-medium shadow-lg whitespace-nowrap border border-solid bg-surface-bright text-on-surface border-outline-variant/30"
        :style="{
          maxWidth: 'min(360px, calc(100vw - 16px))',
          overflow: 'hidden',
          textOverflow: 'ellipsis',
        }"
      >
        <slot name="popover" :value="displayValue" />
      </div>
    </div>

    <!-- Popover：垂直模式 -->
    <div
      v-if="showPopover && slots.popover && vertical"
      class="s-slider-popover absolute pointer-events-none transition-opacity duration-200 ease-out z-20"
      :class="[
        popoverSide === 'left' ? 'right-full' : 'left-full',
        popoverVisible ? 'opacity-100' : 'opacity-0',
      ]"
      :style="{
        bottom: 'clamp(12px, var(--s-slider-progress), calc(100% - 12px))',
        translate: '0 50%',
        [popoverSide === 'left' ? 'marginRight' : 'marginLeft']: `${popoverOffset}px`,
      }"
    >
      <div
        class="s-slider-popover-content rounded-lg px-2 py-1 text-xs font-medium shadow-lg whitespace-nowrap border border-solid bg-surface-bright text-on-surface border-outline-variant/30"
      >
        <slot name="popover" :value="displayValue" />
      </div>
    </div>
  </div>
</template>

<style scoped>
.s-slider[role="slider"]:focus-visible {
  outline: none;
}

.s-slider[role="slider"]:focus-visible .s-slider-thumb {
  outline: 2px solid currentColor;
  outline-offset: 3px;
}

/* 发光放外层，避免被裁切 */
.s-slider-fill-glow {
  --s-slider-glow: 0.4;
  --s-slider-glow-color: var(--s-primary);
  transition: filter 0.4s ease;

  .dark & {
    --s-slider-glow: 1;
  }

  .s-slider--cover & {
    --s-slider-glow: 1;
    --s-slider-glow-color: var(--s-cover);
  }

  .s-slider--glow & {
    filter: drop-shadow(0 0 3px rgb(var(--s-slider-glow-color) / calc(0.8 * var(--s-slider-glow))))
      drop-shadow(0 0 8px rgb(var(--s-slider-glow-color) / calc(0.35 * var(--s-slider-glow))));
    animation: s-slider-breathe 1.4s ease-in-out infinite alternate;

    @media (prefers-reduced-motion: reduce) {
      animation: none;
    }
  }
}

@keyframes s-slider-breathe {
  to {
    filter: drop-shadow(0 0 4px rgb(var(--s-slider-glow-color) / calc(0.95 * var(--s-slider-glow))))
      drop-shadow(0 0 12px rgb(var(--s-slider-glow-color) / calc(0.5 * var(--s-slider-glow))));
  }
}
</style>
