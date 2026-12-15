<script setup lang="ts">
import type { SSelectOption } from "@/components/ui/SSelect.vue";
import type {
  SmartPlaylistCondition,
  SmartPlaylistField,
  SmartPlaylistMatchMode,
  SmartPlaylistOperator,
  SmartPlaylistRules,
  SmartPlaylistSortField,
  SmartPlaylistSortOrder,
} from "@shared/types/playlist";
import { usePlaylistStore } from "@/stores/playlist";

type FieldKind = "text" | "number" | "date";

interface ConditionRow {
  uid: number;
  field: SmartPlaylistField;
  operator: SmartPlaylistOperator;
  textValue: string;
  numberValue: number | null;
}

const props = withDefaults(
  defineProps<{
    /** 当前表单是否处于激活展示状态（控制实时预览请求） */
    active?: boolean;
    /** 是否禁用输入 */
    disabled?: boolean;
  }>(),
  { active: true, disabled: false },
);

const emit = defineEmits<{
  "update:preview": [payload: { count: number; loading: boolean }];
}>();

const { t } = useI18n();
const playlistStore = usePlaylistStore();

let nextRowUid = 1;

const match = ref<SmartPlaylistMatchMode>("all");
const rows = ref<ConditionRow[]>([]);
const sortBy = ref<SmartPlaylistSortField>("scanned_at");
const sortOrder = ref<SmartPlaylistSortOrder>("desc");
const limit = ref<number | null>(null);
let previewToken = 0;

/** 判断字段所属数据类型 */
const getFieldKind = (field: SmartPlaylistField): FieldKind => {
  if (field === "bit_rate" || field === "sample_rate" || field === "play_count") return "number";
  if (field === "scanned_at" || field === "last_played_at") return "date";
  return "text";
};

/** 获取字段对应的默认运算符 */
const getDefaultOperator = (field: SmartPlaylistField): SmartPlaylistOperator => {
  const kind = getFieldKind(field);
  if (kind === "number") return "gt";
  if (kind === "date") return "within_days";
  return "contains";
};

/** 获取数值或时间字段的默认推荐值 */
const getDefaultNumber = (field: SmartPlaylistField): number => {
  switch (field) {
    case "bit_rate":
      return 320;
    case "sample_rate":
      return 44100;
    case "play_count":
      return 1;
    case "scanned_at":
    case "last_played_at":
      return 30;
    default:
      return 0;
  }
};

/** 创建一条默认条件行 */
const createRow = (condition?: SmartPlaylistCondition): ConditionRow => {
  const field: SmartPlaylistField = condition?.field ?? "codec";
  const kind = getFieldKind(field);
  const operator: SmartPlaylistOperator = condition?.operator ?? getDefaultOperator(field);
  if (kind === "text") {
    return {
      uid: nextRowUid++,
      field,
      operator,
      textValue: condition ? String(condition.value ?? "") : "",
      numberValue: null,
    };
  }
  const num = condition ? Number(condition.value) : getDefaultNumber(field);
  return {
    uid: nextRowUid++,
    field,
    operator,
    textValue: "",
    numberValue: Number.isFinite(num) ? num : getDefaultNumber(field),
  };
};

const matchOptions = computed<SSelectOption[]>(() => [
  { value: "all", label: t("collection.smart.matchAll") },
  { value: "any", label: t("collection.smart.matchAny") },
]);

const fieldOptions = computed<SSelectOption[]>(() => [
  { value: "title", label: t("collection.smart.fields.title") },
  { value: "artists", label: t("collection.smart.fields.artists") },
  { value: "album", label: t("collection.smart.fields.album") },
  { value: "date", label: t("collection.smart.fields.date") },
  { value: "genre", label: t("collection.smart.fields.genre") },
  { value: "comment", label: t("collection.smart.fields.comment") },
  { value: "path", label: t("collection.smart.fields.path") },
  { value: "codec", label: t("collection.smart.fields.codec") },
  { value: "bit_rate", label: t("collection.smart.fields.bit_rate") },
  { value: "sample_rate", label: t("collection.smart.fields.sample_rate") },
  { value: "play_count", label: t("collection.smart.fields.play_count") },
  { value: "scanned_at", label: t("collection.smart.fields.scanned_at") },
  { value: "last_played_at", label: t("collection.smart.fields.last_played_at") },
]);

const textOperatorOptions = computed<SSelectOption[]>(() => [
  { value: "contains", label: t("collection.smart.operators.contains") },
  { value: "not_contains", label: t("collection.smart.operators.not_contains") },
  { value: "equals", label: t("collection.smart.operators.equals") },
]);

const numberOperatorOptions = computed<SSelectOption[]>(() => [
  { value: "gt", label: t("collection.smart.operators.gt") },
  { value: "lt", label: t("collection.smart.operators.lt") },
  { value: "equals", label: t("collection.smart.operators.equals") },
]);

const dateOperatorOptions = computed<SSelectOption[]>(() => [
  { value: "within_days", label: t("collection.smart.operators.within_days") },
  { value: "before_days", label: t("collection.smart.operators.before_days") },
]);

const sortFieldOptions = computed<SSelectOption[]>(() => [
  { value: "scanned_at", label: t("collection.smart.fields.scanned_at") },
  { value: "date", label: t("collection.smart.fields.date") },
  { value: "play_count", label: t("collection.smart.fields.play_count") },
  { value: "artists", label: t("collection.smart.fields.artists") },
  { value: "title", label: t("collection.smart.fields.title") },
  { value: "bit_rate", label: t("collection.smart.fields.bit_rate") },
]);

const sortOrderOptions = computed<SSelectOption[]>(() => [
  { value: "desc", label: t("collection.smart.orderDesc") },
  { value: "asc", label: t("collection.smart.orderAsc") },
]);

/** 根据字段类型返回可用运算符列表 */
const getOperatorOptions = (field: SmartPlaylistField): SSelectOption[] => {
  const kind = getFieldKind(field);
  if (kind === "number") return numberOperatorOptions.value;
  if (kind === "date") return dateOperatorOptions.value;
  return textOperatorOptions.value;
};

/** 获取数值/时间输入框的单位后缀 */
const getNumberUnit = (field: SmartPlaylistField): string => {
  switch (field) {
    case "bit_rate":
      return t("collection.smart.units.kbps");
    case "sample_rate":
      return t("collection.smart.units.hz");
    case "play_count":
      return t("collection.smart.units.plays");
    case "scanned_at":
    case "last_played_at":
      return t("collection.smart.units.days");
    default:
      return "";
  }
};

/** 切换字段时自动对齐运算符与默认值 */
const handleFieldChange = (row: ConditionRow, nextValue: string | number | boolean): void => {
  const nextField = nextValue as SmartPlaylistField;
  const prevKind = getFieldKind(row.field);
  const nextKind = getFieldKind(nextField);
  row.field = nextField;
  if (prevKind !== nextKind) {
    row.operator = getDefaultOperator(nextField);
    if (nextKind === "text") {
      row.textValue = "";
      row.numberValue = null;
    } else {
      row.textValue = "";
      row.numberValue = getDefaultNumber(nextField);
    }
  } else if (nextKind !== "text" && row.numberValue === null) {
    row.numberValue = getDefaultNumber(nextField);
  }
};

/** 新增一条筛选条件 */
const addCondition = (): void => {
  rows.value.push(createRow());
};

/** 移除指定筛选条件 */
const removeCondition = (uid: number): void => {
  rows.value = rows.value.filter((item) => item.uid !== uid);
};

/**
 * 组装提交与预览用的规则结构
 * @returns 归一化规则对象
 */
const buildRules = (): SmartPlaylistRules => {
  const conditions: SmartPlaylistCondition[] = [];
  for (const row of rows.value) {
    const kind = getFieldKind(row.field);
    if (kind === "text") {
      const text = row.textValue.trim();
      if (!text) continue;
      conditions.push({ field: row.field, operator: row.operator, value: text });
    } else if (row.numberValue !== null && Number.isFinite(row.numberValue)) {
      conditions.push({ field: row.field, operator: row.operator, value: row.numberValue });
    }
  }
  const normalizedLimit =
    limit.value !== null && Number.isFinite(limit.value) && Math.floor(limit.value) > 0
      ? Math.floor(limit.value)
      : undefined;
  return {
    match: match.value,
    conditions,
    sortBy: sortBy.value,
    sortOrder: sortOrder.value,
    ...(normalizedLimit !== undefined ? { limit: normalizedLimit } : {}),
  };
};

/** 防抖请求主进程实时预览命中曲目数 */
const refreshPreview = useDebounceFn(async (): Promise<void> => {
  if (!props.active) return;
  const token = ++previewToken;
  emit("update:preview", { count: 0, loading: true });
  try {
    const result = await playlistStore.previewSmart(buildRules());
    if (token === previewToken) {
      emit("update:preview", { count: result.count, loading: false });
    }
  } catch {
    if (token === previewToken) {
      emit("update:preview", { count: 0, loading: false });
    }
  }
}, 180);

/**
 * 重置表单规则并触发预览
 * @param rules - 可选初始规则，缺省时预置一条音频格式示例条件
 */
const reset = (rules?: SmartPlaylistRules): void => {
  match.value = rules?.match ?? "all";
  sortBy.value = rules?.sortBy ?? "scanned_at";
  sortOrder.value = rules?.sortOrder ?? "desc";
  limit.value = rules?.limit ?? null;
  if (rules) {
    rows.value = rules.conditions.map((item) => createRow(item));
  } else {
    rows.value = [createRow({ field: "codec", operator: "equals", value: "flac" })];
  }
  void refreshPreview();
};

reset();

watch(
  () => props.active,
  (active) => {
    if (active) void refreshPreview();
  },
);

watch(
  [match, rows, sortBy, sortOrder, limit],
  () => {
    if (props.active) void refreshPreview();
  },
  { deep: true },
);

defineExpose({ buildRules, reset, refreshPreview });
</script>

<template>
  <div class="flex flex-col gap-4">
    <!-- 匹配方式与条件列表 -->
    <div class="flex flex-col gap-2.5">
      <div class="flex items-center justify-between gap-3">
        <div class="flex items-center gap-2.5">
          <span class="text-sm text-on-surface">{{ t("collection.smart.matchMode") }}</span>
          <div class="w-40">
            <SSelect v-model="match" :options="matchOptions" :disabled="disabled" />
          </div>
        </div>
        <SButton variant="secondary" size="small" :disabled="disabled" @click="addCondition">
          <template #icon>
            <IconLucidePlus class="size-3.5" />
          </template>
          {{ t("collection.smart.addCondition") }}
        </SButton>
      </div>

      <div v-if="rows.length > 0" class="flex flex-col gap-2 max-h-56 overflow-y-auto pr-1">
        <div
          v-for="row in rows"
          :key="row.uid"
          class="flex items-center gap-2 p-2 rounded-lg bg-on-surface/3 border border-solid border-outline-variant/25"
        >
          <div class="w-32 shrink-0">
            <SSelect
              :model-value="row.field"
              :options="fieldOptions"
              :disabled="disabled"
              @update:model-value="(val) => handleFieldChange(row, val)"
            />
          </div>
          <div class="w-32 shrink-0">
            <SSelect
              v-model="row.operator"
              :options="getOperatorOptions(row.field)"
              :disabled="disabled"
            />
          </div>
          <div class="flex-1 min-w-0">
            <SInput
              v-if="getFieldKind(row.field) === 'text'"
              v-model="row.textValue"
              :placeholder="
                row.field === 'codec'
                  ? t('collection.smart.codecPlaceholder')
                  : t('collection.smart.valuePlaceholder')
              "
              :disabled="disabled"
              clearable
            />
            <SNumberInput
              v-else
              v-model="row.numberValue"
              :min="0"
              :unit="getNumberUnit(row.field)"
              :disabled="disabled"
              class="w-full"
            />
          </div>
          <SButton
            variant="ghost"
            size="small"
            circle
            :disabled="disabled"
            @click="removeCondition(row.uid)"
          >
            <template #icon>
              <IconLucideTrash2 class="size-4 text-on-surface-variant/70" />
            </template>
          </SButton>
        </div>
      </div>
      <div
        v-else
        class="py-4 px-3 rounded-lg bg-on-surface/3 text-center text-xs text-on-surface-variant/60"
      >
        {{ t("collection.smart.emptyConditions") }}
      </div>
    </div>

    <SDivider />

    <!-- 排序与数量限制 -->
    <div class="grid grid-cols-3 gap-3">
      <SFormItem :label="t('collection.smart.sortBy')">
        <SSelect v-model="sortBy" :options="sortFieldOptions" :disabled="disabled" />
      </SFormItem>
      <SFormItem :label="t('collection.smart.sortOrder')">
        <SSelect v-model="sortOrder" :options="sortOrderOptions" :disabled="disabled" />
      </SFormItem>
      <SFormItem :label="t('collection.smart.limit')">
        <SNumberInput
          v-model="limit"
          :min="1"
          :placeholder="t('collection.smart.limitPlaceholder')"
          :unit="t('collection.smart.limitUnit')"
          :disabled="disabled"
          class="w-full"
        />
      </SFormItem>
    </div>
  </div>
</template>
