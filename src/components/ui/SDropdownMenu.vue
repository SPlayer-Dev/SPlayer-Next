<script setup lang="ts">
import { DropdownMenuRadioGroup } from "reka-ui";
import type { Component } from "vue";
import { usePopupZIndex } from "@/composables/useZIndex";

export interface DropdownMenuItem {
  /** 唯一标识 */
  key: string;
  /** 显示文本 */
  label: string;
  /** 图标组件 */
  icon?: Component;
  /** 是否禁用 */
  disabled?: boolean;
  /** 是否显示 */
  show?: boolean;
  /** 分割线：在此项上方显示分割线 */
  separator?: boolean;
  /** 子菜单 */
  children?: DropdownMenuItem[];
}

const props = withDefaults(
  defineProps<{
    /** 菜单项列表 */
    items: DropdownMenuItem[];
    /** 传入当前键时，一级选项使用单选菜单，子菜单仍作为操作入口 */
    selectedKey?: string;
    /** 弹出位置 */
    side?: "top" | "right" | "bottom" | "left";
    /** 对齐方式 */
    align?: "start" | "center" | "end";
    /** 与触发元素的距离（px） */
    sideOffset?: number;
    /** 封面主题模式 */
    cover?: boolean;
  }>(),
  {
    side: "bottom",
    align: "center",
    sideOffset: 4,
    cover: false,
  },
);

const emit = defineEmits<{
  select: [key: string];
}>();

const { zIndex, onOpenChange } = usePopupZIndex();

/** 显示的项 */
const visibleItems = computed(() =>
  props.items
    .map((item) => {
      if (item.children) {
        return { ...item, children: item.children.filter((child) => child.show !== false) };
      }
      return item;
    })
    .filter((item) => item.show !== false && (item.children?.length ?? 1) > 0),
);

const handleSelect = (item: DropdownMenuItem): void => {
  if (item.disabled) return;
  emit("select", item.key);
};

/** 内容区域样式 */
const contentClass = computed(() =>
  [
    "min-w-32 rounded-lg shadow-lg p-1 text-sm data-[state=open]:animate-popover-in data-[state=closed]:animate-popover-out",
    props.cover
      ? "bg-black/55 backdrop-blur-xl backdrop-saturate-160 border border-solid border-white/10"
      : "bg-surface-bright",
  ].join(" "),
);

/** 菜单项样式 */
const menuItemClass = computed(() =>
  [
    "flex items-center gap-2 px-2 py-1.5 rounded-md outline-none select-none cursor-pointer data-[disabled]:opacity-40 data-[disabled]:pointer-events-none",
    props.cover
      ? "text-cover data-[highlighted]:bg-cover/15"
      : "text-on-surface data-[highlighted]:bg-on-surface/12",
  ].join(" "),
);
</script>

<template>
  <DropdownMenuRoot @update:open="onOpenChange">
    <DropdownMenuTrigger as="div" class="inline-flex">
      <slot name="trigger" />
    </DropdownMenuTrigger>

    <DropdownMenuPortal>
      <DropdownMenuContent
        :side="side"
        :align="align"
        :side-offset="sideOffset"
        :avoid-collisions="true"
        :collision-padding="12"
        :style="{ zIndex }"
        :class="contentClass"
      >
        <component
          :is="selectedKey === undefined ? 'div' : DropdownMenuRadioGroup"
          :model-value="selectedKey"
        >
          <template v-for="(item, index) in visibleItems" :key="item.key">
            <SDivider v-if="item.separator && index > 0" class="mx-1.5 my-0.5" :cover="cover" />
            <!-- 子菜单 -->
            <DropdownMenuSub v-if="item.children">
              <DropdownMenuSubTrigger :disabled="item.disabled" :class="menuItemClass">
                <component :is="item.icon" v-if="item.icon" class="size-3.5 opacity-60 shrink-0" />
                <span class="flex-1">{{ item.label }}</span>
                <IconLucideChevronRight class="size-3 opacity-40 shrink-0" />
              </DropdownMenuSubTrigger>
              <DropdownMenuPortal>
                <DropdownMenuSubContent
                  :side-offset="4"
                  :avoid-collisions="true"
                  :collision-padding="12"
                  :style="{ zIndex }"
                  :class="[contentClass, 'max-h-60 overflow-y-auto']"
                >
                  <template v-for="(child, childIndex) in item.children" :key="child.key">
                    <SDivider
                      v-if="child.separator && childIndex > 0"
                      class="mx-1.5 my-0.5"
                      :cover="cover"
                    />
                    <DropdownMenuItem
                      v-else
                      :disabled="child.disabled"
                      :class="menuItemClass"
                      @select="handleSelect(child)"
                    >
                      <component
                        :is="child.icon"
                        v-if="child.icon"
                        class="size-3.5 opacity-60 shrink-0"
                      />
                      <span>{{ child.label }}</span>
                    </DropdownMenuItem>
                  </template>
                </DropdownMenuSubContent>
              </DropdownMenuPortal>
            </DropdownMenuSub>
            <DropdownMenuRadioItem
              v-else-if="selectedKey !== undefined"
              :value="item.key"
              :disabled="item.disabled"
              :class="menuItemClass"
              @select="handleSelect(item)"
            >
              <component :is="item.icon" v-if="item.icon" class="size-3.5 opacity-60 shrink-0" />
              <span class="flex-1 truncate">{{ item.label }}</span>
              <span class="size-3.5 shrink-0">
                <DropdownMenuItemIndicator>
                  <IconLucideCheck
                    class="size-3.5"
                    :class="cover ? 'text-cover' : 'text-primary'"
                  />
                </DropdownMenuItemIndicator>
              </span>
            </DropdownMenuRadioItem>
            <!-- 普通菜单项 -->
            <DropdownMenuItem
              v-else
              :disabled="item.disabled"
              :class="menuItemClass"
              @select="handleSelect(item)"
            >
              <component :is="item.icon" v-if="item.icon" class="size-3.5 opacity-60 shrink-0" />
              <span>{{ item.label }}</span>
            </DropdownMenuItem>
          </template>
        </component>
      </DropdownMenuContent>
    </DropdownMenuPortal>
  </DropdownMenuRoot>
</template>
