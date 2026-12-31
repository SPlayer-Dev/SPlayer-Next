import type { Rectangle } from "electron";
import { miniViews, type MiniLayout, type MiniWindowState } from "@shared/types/miniPlayer";

/**
 * 限制窗口尺寸和视图，兼容旧配置及无效的 IPC 入参
 * @param state - 本次请求的布局
 * @returns 可持久化的布局
 */
export const normalizeMiniLayout = (state: Partial<MiniLayout>): MiniLayout => ({
  view: state.view && miniViews.includes(state.view) ? state.view : "compact",
  width:
    typeof state.width === "number" && Number.isFinite(state.width)
      ? Math.min(460, Math.max(316, Math.round(state.width)))
      : 360,
  pinned: typeof state.pinned === "boolean" ? state.pinned : true,
});

/**
 * 展开时保证所有控件仍在当前显示器工作区内
 * @param state - 用户选择的宽度与上次停靠位置
 * @param area - 当前显示器的工作区，坐标单位为 DIP
 */
export const miniBounds = (state: MiniWindowState, area: Rectangle): Rectangle => {
  const width = Math.min(state.width, area.width);
  const height = Math.min(
    area.height,
    state.view === "compact" ? 82 : state.view === "artwork" ? width + 104 : width + 220,
  );
  const right = area.x + area.width - width;
  const bottom = area.y + area.height - height;
  return {
    x: Math.max(area.x, Math.min(right, state.x ?? right - 24)),
    y: Math.max(area.y, Math.min(bottom, state.y ?? area.y + 24)),
    width,
    height,
  };
};
