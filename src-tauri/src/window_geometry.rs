use serde::{Deserialize, Serialize};
use tauri::{LogicalSize, PhysicalPosition, PhysicalSize, WebviewWindow};

#[derive(Clone, Copy, Debug, Default, Deserialize, PartialEq, Serialize)]
#[serde(default, rename_all = "PascalCase")]
pub(super) struct WindowGeometry {
    has_window_position: bool,
    window_left: i32,
    window_top: i32,
    window_width: Option<f64>,
    window_height: Option<f64>,
}

impl WindowGeometry {
    pub(super) fn capture(window: &WebviewWindow) -> Option<Self> {
        if !window.is_visible().ok()?
            || window.is_minimized().ok()?
            || window.is_maximized().ok()?
        {
            return None;
        }
        let position = window.outer_position().ok()?;
        let size = window
            .inner_size()
            .ok()?
            .to_logical::<f64>(window.scale_factor().ok()?);
        Some(Self {
            has_window_position: true,
            window_left: position.x,
            window_top: position.y,
            window_width: Some(size.width),
            window_height: Some(size.height),
        })
    }

    pub(super) fn restore(self, window: &WebviewWindow) -> tauri::Result<()> {
        if !self.has_window_position {
            return Ok(());
        }

        let monitor = window
            .monitor_from_point(self.window_left.into(), self.window_top.into())?
            .or(window.primary_monitor()?);
        let Some(monitor) = monitor else {
            return Ok(());
        };
        let area = monitor.work_area();
        let size = match (self.window_width, self.window_height) {
            (Some(width), Some(height)) if width > 0.0 && height > 0.0 => {
                LogicalSize::new(width, height)
            }
            _ => window.inner_size()?.to_logical(window.scale_factor()?),
        };
        let physical = size.to_physical::<u32>(monitor.scale_factor());
        let width = physical.width.min(area.size.width);
        let height = physical.height.min(area.size.height);
        let left = self.window_left.clamp(
            area.position.x,
            area.position.x + (area.size.width - width) as i32,
        );
        let top = self.window_top.clamp(
            area.position.y,
            area.position.y + (area.size.height - height) as i32,
        );

        window.set_position(PhysicalPosition::new(left, top))?;
        window.set_size(PhysicalSize::new(width, height))
    }
}
