import { settingsSchema } from "@/settings/schema";
import type { SettingItem, SettingSection } from "@/types/settings-schema";

/** 设置搜索结果 */
export interface SettingSearchResult {
  categoryId: string;
  itemKey: string;
  parentKeys: string[];
  label: string;
  description: string;
  categoryLabel: string;
}

/**
 * 按标签、描述和关键词检索设置项
 * @param query - 搜索词
 * @param translate - i18n 翻译函数
 * @param hasKey - i18n 键是否存在
 * @returns 匹配的设置项
 */
export const searchSettings = (
  query: string,
  translate: (key: string, params?: Record<string, string>) => string,
  hasKey: (key: string) => boolean,
): SettingSearchResult[] => {
  const keyword = query.trim().toLowerCase();
  if (!keyword) return [];
  const out: SettingSearchResult[] = [];
  for (const cat of settingsSchema) {
    /**
     * 检索设置项及子项
     * @param items - 当前层设置项
     * @param parentKeys - 从外到内的父项键名
     * @param section - 当前设置分区
     */
    const searchItems = (
      items: SettingItem[],
      parentKeys: string[],
      section: SettingSection,
    ): void => {
      const { labelKey: sectionKey, params } = section;
      const sectionLabel = sectionKey ? translate(sectionKey, params) : "";
      for (const item of items) {
        if (item.visible && !item.visible()) continue;
        if (item.searchable !== false) {
          const labelKey = item.labelKey ?? `settings.${item.key}.label`;
          const descriptionKey = item.descriptionKey ?? `settings.${item.key}.description`;
          const label = item.label ?? (hasKey(labelKey) ? translate(labelKey, params) : "");
          const desc = item.hideDescription
            ? ""
            : (item.description ??
              (hasKey(descriptionKey) ? translate(descriptionKey, params) : ""));
          const kw =
            item.keywords
              ?.map((key) => {
                if (typeof key !== "string") return key.label;
                return hasKey(key) ? translate(key, params) : "";
              })
              .join(" ") ?? "";
          if (label && `${sectionLabel} ${label} ${desc} ${kw}`.toLowerCase().includes(keyword)) {
            out.push({
              categoryId: cat.id,
              itemKey: item.key,
              parentKeys,
              label,
              description: desc,
              categoryLabel: [translate(`settings.group.${cat.id}`), sectionLabel]
                .filter(Boolean)
                .join(" / "),
            });
          }
        }
        if (item.children) {
          searchItems(item.children, [...parentKeys, item.key], section);
        }
      }
    };
    for (const sec of cat.sections ?? []) {
      if (sec.visible && !sec.visible()) continue;
      searchItems(sec.items, [], sec);
    }
  }
  return out;
};
