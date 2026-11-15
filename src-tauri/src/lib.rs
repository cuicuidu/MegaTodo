mod window_geometry;

use chrono::{DateTime, Local, NaiveDateTime};
use serde::{Deserialize, Serialize};
use std::{
    fs,
    path::PathBuf,
    sync::{
        atomic::{AtomicBool, Ordering},
        mpsc, Arc, Mutex,
    },
    thread,
    time::Duration,
};
use tauri::{
    image::Image,
    menu::{Menu, MenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    AppHandle, Emitter, Manager, RunEvent, State, UserAttentionType, WebviewWindow, WindowEvent,
};
use tauri_plugin_autostart::{ManagerExt, MacosLauncher};
use tauri_plugin_notification::{NotificationExt, PermissionState};
use window_geometry::WindowGeometry;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TodoTask {
    #[serde(rename = "Id")]
    pub id: String,
    #[serde(rename = "Title")]
    pub title: String,
    #[serde(rename = "Note")]
    pub note: String,
    #[serde(rename = "Completed")]
    pub completed: bool,
    #[serde(rename = "Priority")]
    pub priority: String,
    #[serde(rename = "DueDate")]
    pub due_date: String,
    #[serde(rename = "ReminderAt")]
    pub reminder_at: String,
    #[serde(rename = "RemindedAt")]
    pub reminded_at: String,
    #[serde(rename = "CreatedAt")]
    pub created_at: String,
    #[serde(rename = "UpdatedAt")]
    pub updated_at: String,
    #[serde(rename = "CompletedAt", default)]
    pub completed_at: String,
    #[serde(rename = "Order", default)]
    pub order: i64,
}

#[derive(Debug, Clone, Serialize)]
pub struct ReminderPayload {
    #[serde(rename = "Titles")]
    pub titles: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AppState {
    #[serde(rename = "Tasks", default)]
    pub tasks: Vec<TodoTask>,
    #[serde(rename = "AutoStartEnabled", default)]
    pub auto_start_enabled: bool,
    #[serde(rename = "AutoStartHidden", default)]
    pub auto_start_hidden: bool,
    #[serde(rename = "TopMost", default = "default_true")]
    pub top_most: bool,
    #[serde(rename = "Opacity", default = "default_opacity")]
    pub opacity: f64,
    #[serde(flatten)]
    window_geometry: WindowGeometry,
}

impl Default for AppState {
    fn default() -> Self {
        Self {
            tasks: Vec::new(),
            auto_start_enabled: false,
            auto_start_hidden: false,
            top_most: true,
            opacity: default_opacity(),
            window_geometry: WindowGeometry::default(),
        }
    }
}

fn default_true() -> bool {
    true
}

fn default_opacity() -> f64 {
    56.0
}

#[derive(Clone)]
struct Store {
    state: Arc<Mutex<AppState>>,
    window_geometry_dirty: Arc<AtomicBool>,
}

impl Store {
    fn flush_window_geometry(&self) {
        if let Ok(state) = self.state.lock() {
            if self.window_geometry_dirty.load(Ordering::Relaxed) {
                match save_state_to_disk(&state) {
                    Ok(()) => self.window_geometry_dirty.store(false, Ordering::Relaxed),
                    Err(error) => eprintln!("could not save window geometry: {error}"),
                }
            }
        }
    }
}

#[tauri::command]
fn load_state(store: State<'_, Store>) -> Result<AppState, String> {
    store
        .state
        .lock()
        .map(|state| state.clone())
        .map_err(|error| error.to_string())
}

#[tauri::command]
fn save_state(store: State<'_, Store>, state: AppState) -> Result<(), String> {
    {
        let mut current = store.state.lock().map_err(|error| error.to_string())?;
        let mut next = normalize_state(state);
        // Window events can update the geometry after the frontend loaded its state.
        next.window_geometry = current.window_geometry;
        *current = next;
        save_state_to_disk(&current)?;
    }
    Ok(())
}

#[tauri::command]
fn set_topmost(window: WebviewWindow, store: State<'_, Store>, topmost: bool) -> Result<(), String> {
    window
        .set_always_on_top(topmost)
        .map_err(|error| error.to_string())?;
    {
        let mut current = store.state.lock().map_err(|error| error.to_string())?;
        current.top_most = topmost;
        save_state_to_disk(&current)?;
    }
    Ok(())
}

#[tauri::command]
fn get_autostart_enabled(app: AppHandle, store: State<'_, Store>) -> Result<bool, String> {
    let enabled = app
        .autolaunch()
        .is_enabled()
        .map_err(|error| error.to_string())?;

    {
        let mut current = store.state.lock().map_err(|error| error.to_string())?;
        if current.auto_start_enabled != enabled {
            current.auto_start_enabled = enabled;
            save_state_to_disk(&current)?;
        }
    }

    Ok(enabled)
}

#[tauri::command]
fn set_autostart_enabled(
    app: AppHandle,
    store: State<'_, Store>,
    enabled: bool,
) -> Result<(), String> {
    let autostart = app.autolaunch();
    let result = if enabled {
        autostart.enable()
    } else {
        autostart.disable()
    };
    result.map_err(|error| error.to_string())?;

    let enabled = autostart.is_enabled().unwrap_or(enabled);
    {
        let mut current = store.state.lock().map_err(|error| error.to_string())?;
        current.auto_start_enabled = enabled;
        save_state_to_disk(&current)?;
    }

    Ok(())
}

#[tauri::command]
fn set_autostart_hidden(store: State<'_, Store>, enabled: bool) -> Result<(), String> {
    {
        let mut current = store.state.lock().map_err(|error| error.to_string())?;
        current.auto_start_hidden = enabled;
        save_state_to_disk(&current)?;
    }
    Ok(())
}

#[tauri::command]
fn hide_to_tray(window: WebviewWindow) -> Result<(), String> {
    window.hide().map_err(|error| error.to_string())
}

pub fn run() {
    let initial_state = normalize_state(load_state_from_disk());

    tauri::Builder::default()
        .plugin(tauri_plugin_notification::init())
        .manage(Store {
            state: Arc::new(Mutex::new(initial_state)),
            window_geometry_dirty: Arc::new(AtomicBool::new(false)),
        })
        .setup(|app| {
            app.handle().plugin(tauri_plugin_autostart::init(
                MacosLauncher::LaunchAgent,
                Some(vec!["--hidden"]),
            ))?;
            sync_autostart_enabled(app.handle());
            setup_window(app.handle());
            setup_tray(app)?;
            ensure_notification_permission(app.handle());
            start_reminder_worker(app.handle().clone());
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            load_state,
            save_state,
            set_topmost,
            get_autostart_enabled,
            set_autostart_enabled,
            set_autostart_hidden,
            hide_to_tray
        ])
        .build(tauri::generate_context!())
        .expect("error while building MegaTodo")
        .run(|app, event| {
            if matches!(event, RunEvent::Exit) {
                app.state::<Store>().flush_window_geometry();
            }
        });
}

fn setup_window(app: &AppHandle) {
    let Some(window) = app.get_webview_window("main") else {
        return;
    };
    let store = app.state::<Store>();
    let (top_most, auto_start_hidden, geometry) = {
        let state = store
            .state
            .lock()
            .expect("app state is available at startup");
        (
            state.top_most,
            state.auto_start_hidden,
            state.window_geometry,
        )
    };

    let _ = window.set_skip_taskbar(true);
    let _ = window.set_always_on_top(top_most);
    if let Err(error) = geometry.restore(&window) {
        eprintln!("could not restore window geometry: {error}");
    }
    if !(launched_with_hidden_arg() && auto_start_hidden) {
        show_main_window(app);
    }
    track_window_geometry(&window, store.inner().clone());
}

fn track_window_geometry(window: &WebviewWindow, store: Store) {
    let (changed, pending) = mpsc::channel();
    let writer = store.clone();
    thread::spawn(move || {
        while pending.recv().is_ok() {
            // Wait for the drag or resize to settle before writing the state file.
            while pending.recv_timeout(Duration::from_millis(250)).is_ok() {}
            writer.flush_window_geometry();
        }
    });

    let tracked_window = window.clone();
    window.on_window_event(move |event| {
        if !matches!(event, WindowEvent::Moved(_) | WindowEvent::Resized(_)) {
            return;
        }
        let Some(geometry) = WindowGeometry::capture(&tracked_window) else {
            return;
        };
        if let Ok(mut state) = store.state.lock() {
            if state.window_geometry != geometry {
                state.window_geometry = geometry;
                store.window_geometry_dirty.store(true, Ordering::Relaxed);
                let _ = changed.send(());
            }
        }
    });
}

fn launched_with_hidden_arg() -> bool {
    std::env::args().any(|argument| argument.eq_ignore_ascii_case("--hidden"))
}

fn sync_autostart_enabled(app: &AppHandle) {
    let Ok(enabled) = app.autolaunch().is_enabled() else {
        return;
    };

    let Some(store) = app.try_state::<Store>() else {
        return;
    };

    if let Ok(mut state) = store.state.lock() {
        if state.auto_start_enabled != enabled {
            state.auto_start_enabled = enabled;
            let _ = save_state_to_disk(&state);
        }
    };
}

fn setup_tray(app: &mut tauri::App) -> tauri::Result<()> {
    let show_item = MenuItem::with_id(app, "show", "显示窗口", true, None::<&str>)?;
    let hide_item = MenuItem::with_id(app, "hide", "隐藏到托盘", true, None::<&str>)?;
    let quit_item = MenuItem::with_id(app, "quit", "退出", true, None::<&str>)?;
    let menu = Menu::with_items(app, &[&show_item, &hide_item, &quit_item])?;
    let icon = make_tray_icon();

    TrayIconBuilder::new()
        .tooltip("MegaTodo")
        .icon(icon)
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| match event.id().as_ref() {
            "show" => show_main_window(app),
            "hide" => {
                if let Some(window) = app.get_webview_window("main") {
                    let _ = window.hide();
                }
            }
            "quit" => app.exit(0),
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                show_main_window(tray.app_handle());
            }
        })
        .build(app)?;

    Ok(())
}

fn make_tray_icon() -> Image<'static> {
    const SIZE: u32 = 64;
    let mut rgba = vec![0_u8; (SIZE * SIZE * 4) as usize];

    for y in 0..SIZE {
        for x in 0..SIZE {
            let dx = x as f32 - 32.0;
            let dy = y as f32 - 32.0;
            let distance = (dx * dx + dy * dy).sqrt();
            let offset = ((y * SIZE + x) * 4) as usize;

            if distance <= 27.0 {
                let shade = (1.0 - (y as f32 / SIZE as f32)) * 38.0;
                rgba[offset] = (18.0 + shade) as u8;
                rgba[offset + 1] = (46.0 + shade) as u8;
                rgba[offset + 2] = (38.0 + shade) as u8;
                rgba[offset + 3] = 255;
            }
        }
    }

    draw_line(&mut rgba, SIZE, 20, 35, 29, 44);
    draw_line(&mut rgba, SIZE, 29, 44, 46, 22);
    Image::new_owned(rgba, SIZE, SIZE)
}

fn draw_line(rgba: &mut [u8], size: u32, x0: i32, y0: i32, x1: i32, y1: i32) {
    let dx = (x1 - x0).abs();
    let sx = if x0 < x1 { 1 } else { -1 };
    let dy = -(y1 - y0).abs();
    let sy = if y0 < y1 { 1 } else { -1 };
    let mut err = dx + dy;
    let mut x = x0;
    let mut y = y0;

    loop {
        paint_dot(rgba, size, x, y);
        if x == x1 && y == y1 {
            break;
        }
        let e2 = 2 * err;
        if e2 >= dy {
            err += dy;
            x += sx;
        }
        if e2 <= dx {
            err += dx;
            y += sy;
        }
    }
}

fn paint_dot(rgba: &mut [u8], size: u32, cx: i32, cy: i32) {
    for y in (cy - 3)..=(cy + 3) {
        for x in (cx - 3)..=(cx + 3) {
            if x < 0 || y < 0 || x >= size as i32 || y >= size as i32 {
                continue;
            }
            let dx = x - cx;
            let dy = y - cy;
            if dx * dx + dy * dy > 10 {
                continue;
            }
            let offset = (((y as u32 * size) + x as u32) * 4) as usize;
            rgba[offset] = 255;
            rgba[offset + 1] = 255;
            rgba[offset + 2] = 255;
            rgba[offset + 3] = 255;
        }
    }
}

fn show_main_window(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.set_skip_taskbar(true);
        let _ = window.show();
        let _ = window.unminimize();
        let _ = window.set_focus();
    }
}

fn start_reminder_worker(app: AppHandle) {
    thread::spawn(move || loop {
        if let Err(error) = check_reminders(&app) {
            eprintln!("reminder check failed: {error}");
        }
        thread::sleep(Duration::from_secs(5));
    });
}

fn check_reminders(app: &AppHandle) -> Result<(), String> {
    let store = app
        .try_state::<Store>()
        .ok_or_else(|| "Store is not available".to_string())?;
    let mut due_titles = Vec::new();
    let mut next_state = None;

    {
        let mut state = store.state.lock().map_err(|error| error.to_string())?;
        let now = Local::now();

        for task in &mut state.tasks {
            if task.completed || !task.reminded_at.trim().is_empty() {
                continue;
            }

            if let Some(reminder) = parse_task_datetime(&task.reminder_at) {
                if reminder <= now {
                    task.reminded_at = now.to_rfc3339();
                    due_titles.push(task.title.clone());
                }
            }
        }

        if !due_titles.is_empty() {
            save_state_to_disk(&state)?;
            next_state = Some(state.clone());
        }
    }

    if due_titles.is_empty() {
        return Ok(());
    }

    show_reminder_window(app);

    let body = if due_titles.len() == 1 {
        due_titles[0].clone()
    } else {
        let mut lines = vec![format!("有 {} 个任务到了提醒时间", due_titles.len())];
        lines.extend(due_titles.iter().take(3).map(|title| format!("• {title}")));
        lines.join("\n")
    };

    ensure_notification_permission(app);
    let _ = app.notification().builder().title("待办提醒").body(&body).show();

    let _ = app.emit(
        "reminder-due",
        ReminderPayload {
            titles: due_titles.clone(),
        },
    );

    if let Some(state) = next_state {
        let _ = app.emit("state-updated", state);
    }

    Ok(())
}

fn ensure_notification_permission(app: &AppHandle) {
    match app.notification().permission_state() {
        Ok(PermissionState::Granted) => {}
        Ok(_) => {
            let _ = app.notification().request_permission();
        }
        Err(error) => eprintln!("notification permission check failed: {error}"),
    }
}

fn show_reminder_window(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.set_skip_taskbar(true);
        let _ = window.show();
        let _ = window.unminimize();
        let _ = window.set_focus();
        let _ = window.request_user_attention(Some(UserAttentionType::Critical));
    }
}

fn state_path() -> PathBuf {
    appdata_root().join("MegaTodo").join("tasks.json")
}

fn legacy_state_path() -> PathBuf {
    appdata_root().join("DeskTodo").join("tasks.json")
}

fn appdata_root() -> PathBuf {
    std::env::var_os("APPDATA")
        .map(PathBuf::from)
        .unwrap_or_else(|| std::env::current_dir().unwrap_or_else(|_| PathBuf::from(".")))
}

fn load_state_from_disk() -> AppState {
    let path = if state_path().exists() {
        state_path()
    } else {
        legacy_state_path()
    };

    match fs::read_to_string(path) {
        Ok(content) => serde_json::from_str::<AppState>(&content).unwrap_or_default(),
        Err(_) => AppState::default(),
    }
}

fn save_state_to_disk(state: &AppState) -> Result<(), String> {
    let path = state_path();
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|error| error.to_string())?;
    }
    let content = serde_json::to_string(state).map_err(|error| error.to_string())?;
    fs::write(path, content).map_err(|error| error.to_string())
}

fn normalize_state(mut state: AppState) -> AppState {
    state.opacity = normalize_opacity(state.opacity);

    for (index, task) in state.tasks.iter_mut().enumerate() {
        if task.id.trim().is_empty() {
            task.id = uuid::Uuid::new_v4().simple().to_string();
        }
        if task.priority.trim().is_empty() {
            task.priority = "medium".to_string();
        }
        if task.created_at.trim().is_empty() {
            task.created_at = Local::now().to_rfc3339();
        }
        if task.updated_at.trim().is_empty() {
            task.updated_at = task.created_at.clone();
        }
        if task.completed && task.completed_at.trim().is_empty() {
            task.completed_at = task.updated_at.clone();
        }
        if !task.completed {
            task.completed_at.clear();
        }
        if task.order <= 0 {
            task.order = ((index + 1) * 1024) as i64;
        }
    }
    state
}

fn normalize_opacity(value: f64) -> f64 {
    if !value.is_finite() || value <= 0.0 {
        return default_opacity();
    }
    value.clamp(35.0, 90.0)
}

fn parse_task_datetime(value: &str) -> Option<DateTime<Local>> {
    let value = value.trim();
    if value.is_empty() {
        return None;
    }

    let normalized = trim_extra_fraction_digits(value);
    if let Ok(parsed) = DateTime::parse_from_rfc3339(&normalized) {
        return Some(parsed.with_timezone(&Local));
    }

    for format in [
        "%Y-%m-%dT%H:%M:%S%.f",
        "%Y-%m-%d %H:%M:%S%.f",
        "%Y-%m-%dT%H:%M",
        "%Y-%m-%d %H:%M",
    ] {
        if let Ok(parsed) = NaiveDateTime::parse_from_str(&normalized, format) {
            return parsed.and_local_timezone(Local).single();
        }
    }

    None
}

fn trim_extra_fraction_digits(value: &str) -> String {
    let Some(dot_index) = value.find('.') else {
        return value.to_string();
    };

    let fraction_start = dot_index + 1;
    let mut fraction_end = fraction_start;
    for character in value[fraction_start..].chars() {
        if character.is_ascii_digit() {
            fraction_end += character.len_utf8();
        } else {
            break;
        }
    }

    if fraction_end - fraction_start <= 3 {
        return value.to_string();
    }

    let mut output = String::new();
    output.push_str(&value[..fraction_start + 3]);
    output.push_str(&value[fraction_end..]);
    output
}
