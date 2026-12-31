use windows::{
    Win32::{
        Foundation::{HWND, RECT},
        UI::WindowsAndMessaging::{FindWindowExW, GetWindowRect},
    },
    core::w,
};

use crate::{
    strategy::{
        AvailableSpace, ExtraLayoutInfo, LayoutParams, Rect, SystemType, TaskbarLayout,
        TaskbarStrategy,
    },
    uia::TaskbarScanner,
    utils::{BRIDGE_CLASS, check_registry_value, find_taskbar_hwnd, read_system_uses_light_theme},
};

pub struct Win11Strategy {
    h_taskbar: HWND,
    scanner: Option<TaskbarScanner>,
}

impl Win11Strategy {
    pub fn new() -> Self {
        Self {
            h_taskbar: HWND::default(),
            scanner: None,
        }
    }

    fn is_taskbar_center_align() -> bool {
        check_registry_value("TaskbarAl", |val| val == 1, true)
    }
}

impl TaskbarStrategy for Win11Strategy {
    fn init(&mut self) -> bool {
        let Some(hwnd) = find_taskbar_hwnd() else {
            error!("Win11 初始化失败，找不到 Shell_TrayWnd");
            return false;
        };

        let h_bridge =
            unsafe { FindWindowExW(Some(hwnd), None, BRIDGE_CLASS, None) }.unwrap_or_default();

        if h_bridge.0.is_null() {
            error!("Win11 初始化失败，找不到 XAML 桥");
            return false;
        }

        self.h_taskbar = hwnd;
        debug!("Win11 策略初始化成功");
        true
    }

    fn embed_window(&self, child_wnd: HWND) -> bool {
        super::embed_child_window(child_wnd, self.h_taskbar)
    }

    fn taskbar_hwnd(&self) -> HWND {
        self.h_taskbar
    }

    /// 扫描任务栏两侧的可用空间，不缓存收起期间退化的控件边界
    fn update_layout(&mut self, _params: LayoutParams) -> Option<TaskbarLayout> {
        let mut tb_rect = RECT::default();
        unsafe { GetWindowRect(self.h_taskbar, &raw mut tb_rect) }.ok()?;

        let tray_rect = unsafe {
            let h_notify = FindWindowExW(Some(self.h_taskbar), None, w!("TrayNotifyWnd"), None)
                .unwrap_or_default();

            let mut rc = RECT::default();
            if !h_notify.0.is_null() {
                let _ = GetWindowRect(h_notify, &raw mut rc);
            }

            Rect {
                x: rc.left,
                y: rc.top,
                width: rc.right - rc.left,
                height: rc.bottom - rc.top,
            }
        };

        if self.scanner.is_none() {
            match TaskbarScanner::new() {
                Ok(s) => self.scanner = Some(s),
                Err(_) => {
                    error!("Scanner 初始化失败");
                    return None;
                }
            }
        }

        let uia_bounds = match self.scanner.as_ref()?.scan_taskbar(self.h_taskbar) {
            Ok(bounds) => bounds,
            Err(_) => {
                error!("scan_taskbar 失败");
                self.scanner = None;
                return None;
            }
        };

        let is_centered = Self::is_taskbar_center_align();
        let tb_height = tb_rect.bottom - tb_rect.top;

        let content_left = uia_bounds.content.x;
        let content_right = content_left.checked_add(uia_bounds.content.width)?;
        if content_left < tb_rect.left
            || content_right > tb_rect.right
            || content_left >= content_right
        {
            return None;
        }

        let left_x = if uia_bounds.widgets.width > 0 && uia_bounds.widgets.x < content_left {
            uia_bounds.widgets.x + uia_bounds.widgets.width
        } else {
            tb_rect.left
        };

        let left_width = (content_left - left_x).max(0);

        let left_space = Rect {
            x: left_x,
            y: tb_rect.top,
            width: left_width,
            height: tb_height,
        };

        let right_x = content_right;

        let right_right_edge =
            if uia_bounds.widgets.width > 0 && uia_bounds.widgets.x > content_right {
                uia_bounds.widgets.x
            } else if tray_rect.width > 0 {
                tray_rect.x
            } else {
                tb_rect.right
            };

        let right_width = (right_right_edge - right_x).max(0);

        let right_space = Rect {
            x: right_x,
            y: tb_rect.top,
            width: right_width,
            height: tb_height,
        };

        Some(TaskbarLayout {
            space: AvailableSpace {
                left: left_space,
                right: right_space,
            },
            extra: ExtraLayoutInfo {
                system_type: SystemType::Win11,
                is_centered,
                is_light: read_system_uses_light_theme(),
            },
        })
    }

    fn restore(&self) {}
}

impl Drop for Win11Strategy {
    fn drop(&mut self) {
        self.restore();
    }
}
