const collectionScrollTops = new Map<string, number>();

/**
 * 记录路由滚动位置
 * @param scope - 主布局独占记录，合集详情跨实例共享记录
 */
export const useRouteScrollMemory = (scope: "layout" | "collection") => {
  const scrollTops = scope === "collection" ? collectionScrollTops : new Map<string, number>();

  /** 读取路由上次离开时的滚动位置 */
  const getSavedScrollTop = (key: string): number => scrollTops.get(key) ?? 0;

  /** 只保留最近离开的 10 条非零滚动位置 */
  const saveScrollTop = (key: string, top: number): void => {
    scrollTops.delete(key);
    if (top <= 0) return;
    scrollTops.set(key, top);
    if (scrollTops.size > 10) {
      scrollTops.delete(scrollTops.keys().next().value!);
    }
  };

  return { getSavedScrollTop, saveScrollTop };
};
