use std::path::PathBuf;
use std::sync::{Mutex, PoisonError};
use std::time::Duration;

use bergamot_core::{ActionDescriptor, ActionInvocation};
use serde::Serialize;
use tauri::menu::{Menu, MenuItem};
use tauri::tray::TrayIconBuilder;
use tauri::{
    AppHandle, Emitter, LogicalPosition, LogicalSize, Manager, Monitor, PhysicalPosition, Position,
    WebviewWindow,
};

const WHEEL_RADIUS: f64 = 210.0;
const HUD_WIDTH: f64 = 420.0;
const TRAY_ID: &str = "bergamotto";
/// The time the wheel has to animate out: `leaveTime` in motion.tsx, and the trip to its page.
const WHEEL_LEAVE: Duration = Duration::from_millis(180);

#[derive(Clone, Copy, PartialEq, Eq)]
pub enum WheelMode {
    Select,
    NativeDrag,
    AwaitDrop,
}

#[derive(Clone, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WheelPresentation {
    pub files: Vec<String>,
    pub actions: Vec<ActionDescriptor>,
    pub drag_session: Option<u64>,
    pub modifier_key: bergamot_core::ModifierKey,
}

#[derive(Default)]
pub struct WheelSession {
    pub presentation: WheelPresentation,
    dropped_files: Option<Vec<PathBuf>>,
    pending_drop: Option<PendingDrop>,
    serial: u64,
}

struct PendingDrop {
    session: u64,
    invocation: Option<ActionInvocation>,
}

impl WheelSession {
    pub fn clear(&mut self) {
        self.presentation = WheelPresentation::default();
        self.dropped_files = None;
        self.pending_drop = None;
    }

    pub fn record_drop(&mut self, files: Vec<PathBuf>) -> Option<u64> {
        let session = self.presentation.drag_session?;
        if self.dropped_files.is_some() {
            return None;
        }
        self.dropped_files = Some(files);
        Some(session)
    }

    pub fn claim_drop(
        &mut self,
        session: u64,
        mut invocation: ActionInvocation,
    ) -> Result<(), String> {
        if self.presentation.drag_session != Some(session) {
            return Err("This drag session has ended".into());
        }
        invocation.context.files = self
            .dropped_files
            .take_if(|files| !files.is_empty() && *files == invocation.context.files)
            .ok_or("Selected files do not match the native drop")?;
        self.presentation.drag_session = None;
        self.pending_drop = Some(PendingDrop {
            session,
            invocation: Some(invocation),
        });
        Ok(())
    }

    pub fn take_invocation(
        &mut self,
        session: u64,
        invocation: ActionInvocation,
    ) -> Result<ActionInvocation, String> {
        let pending = self
            .pending_drop
            .as_mut()
            .filter(|pending| pending.session == session)
            .ok_or("This drag session has ended")?;
        pending
            .invocation
            .take_if(|selected| *selected == invocation)
            .ok_or_else(|| "This drop did not select that action and files".into())
    }

    pub fn end_drag(&mut self, session: u64, unless_dropped: bool) -> bool {
        if self.presentation.drag_session != Some(session)
            || (unless_dropped && self.dropped_files.is_some())
        {
            return false;
        }
        self.clear();
        true
    }
}

pub type WheelState = Mutex<WheelSession>;

fn window(app: &AppHandle, label: &str) -> tauri::Result<WebviewWindow> {
    app.get_webview_window(label)
        .ok_or(tauri::Error::WindowNotFound)
}

/// Sizes a window for the monitor it is on.
///
/// A hidden window can keep its old size and scale factor when the display scale changes, so a
/// logical size would be converted with the old scale. Call this after moving the window,
/// because moving it to a monitor with another scale resizes it.
#[cfg(target_os = "windows")]
fn fit_to_monitor(window: &WebviewWindow, size: LogicalSize<f64>) -> tauri::Result<()> {
    let scale = match window.current_monitor()? {
        Some(monitor) => monitor.scale_factor(),
        None => window.scale_factor()?,
    };
    window.set_size(size.to_physical::<u32>(scale))
}

fn active_monitor(app: &AppHandle, position: Option<(f64, f64)>) -> Option<Monitor> {
    position
        .or_else(|| app.cursor_position().ok().map(|point| (point.x, point.y)))
        .and_then(|(x, y)| app.monitor_from_point(x, y).ok().flatten())
        .or_else(|| app.primary_monitor().ok().flatten())
}

pub fn open_studio(app: &AppHandle) -> tauri::Result<()> {
    let studio = window(app, "studio")?;
    studio.unminimize()?;
    studio.show()?;
    studio.set_focus()
}

pub fn show_wheel(
    app: &AppHandle,
    files: Vec<String>,
    actions: Vec<ActionDescriptor>,
    position: Option<Position>,
    mode: WheelMode,
) -> tauri::Result<()> {
    let wheel = window(app, "wheel")?;
    let native_drag = mode == WheelMode::NativeDrag;
    match position {
        Some(Position::Logical(point)) => {
            set_logical_wheel_position(
                &wheel,
                LogicalPosition::new(point.x - WHEEL_RADIUS, point.y - WHEEL_RADIUS),
            )?;
        }
        Some(Position::Physical(point)) => {
            let scale = if cfg!(target_os = "windows") {
                app.monitor_from_point(point.x.into(), point.y.into())?
                    .map(|monitor| monitor.scale_factor())
                    .unwrap_or(wheel.scale_factor()?)
            } else {
                wheel.scale_factor()?
            };
            let radius = WHEEL_RADIUS * scale;
            wheel.set_position(PhysicalPosition::new(
                f64::from(point.x) - radius,
                f64::from(point.y) - radius,
            ))?;
        }
        None => center_wheel(app, &wheel)?,
    }
    #[cfg(target_os = "windows")]
    fit_to_monitor(
        &wheel,
        LogicalSize::new(WHEEL_RADIUS * 2.0, WHEEL_RADIUS * 2.0),
    )?;
    let presentation = {
        let state = app.state::<WheelState>();
        let mut state = state.lock().unwrap_or_else(PoisonError::into_inner);
        state.clear();
        state.serial += 1;
        state.presentation = WheelPresentation {
            files,
            actions,
            drag_session: native_drag.then_some(state.serial),
            modifier_key: app
                .state::<std::sync::Arc<bergamot_core::SettingsStore>>()
                .snapshot()
                .modifier_key,
        };
        state.presentation.clone()
    };
    app.emit_to("wheel", "wheel:present", presentation)?;
    wheel.set_focusable(!native_drag)?;
    set_wheel_input_region(&wheel, mode == WheelMode::Select)?;
    if native_drag {
        return show_without_activation(&wheel);
    }
    #[cfg(target_os = "linux")]
    if show_with_x11_focus(&wheel)? {
        return Ok(());
    }
    wheel.show()?;
    wheel.set_focus()
}

/// Shows and focuses the wheel on X11. Returns false on Wayland.
///
/// `show` is queued on Linux, so `set_focus` right after it finds a hidden window and does
/// nothing. Window managers also refuse focus to a window whose last input is older than the
/// active window's, and the global shortcut is input GTK never sees. Hence the server time.
#[cfg(target_os = "linux")]
fn show_with_x11_focus(wheel: &WebviewWindow) -> tauri::Result<bool> {
    use gtk::{gdk, prelude::*};

    let window = wheel.gtk_window()?;
    let Some(base) = window.window() else {
        return Ok(false);
    };
    let Some(surface) = base.downcast_ref::<gdkx11::X11Window>() else {
        return Ok(false);
    };
    // GDK waits for a property event to read the time, so the window must receive them.
    base.set_events(base.events() | gdk::EventMask::PROPERTY_CHANGE_MASK);
    let time = gdkx11::functions::x11_get_server_time(surface);
    surface.set_user_time(time);
    window.show_all();
    window.present_with_time(time);
    Ok(true)
}

#[cfg(target_os = "linux")]
fn wheel_input_region(size: i32) -> gtk::cairo::Region {
    use gtk::cairo::{RectangleInt, Region};

    // Match the visible wheel and leave the bottom caption controls clickable.
    let center = size / 2;
    let radius = size * 174 / 420;
    let mut rows: Vec<_> = (-radius..=radius)
        .map(|y| {
            let half = f64::from(radius * radius - y * y).sqrt() as i32;
            RectangleInt::new(center - half, center + y, 2 * half + 1, 1)
        })
        .collect();
    let caption_inset = size * 27 / 420;
    let caption_height = size * 42 / 420;
    rows.push(RectangleInt::new(
        caption_inset,
        size - caption_height,
        size - 2 * caption_inset,
        caption_height,
    ));
    Region::create_rectangles(&rows)
}

fn set_wheel_input_region(wheel: &WebviewWindow, limited: bool) -> tauri::Result<()> {
    #[cfg(target_os = "linux")]
    {
        use gtk::prelude::*;

        let region = limited.then(|| wheel_input_region((WHEEL_RADIUS * 2.0) as i32));
        wheel
            .gtk_window()?
            .input_shape_combine_region(region.as_ref());
    }
    #[cfg(not(target_os = "linux"))]
    let _ = (wheel, limited);
    Ok(())
}

fn center_wheel(app: &AppHandle, wheel: &WebviewWindow) -> tauri::Result<()> {
    #[cfg(target_os = "linux")]
    if os_adapter::is_wayland() {
        return wheel.center();
    }
    let Some(monitor) = active_monitor(app, None) else {
        return wheel.center();
    };
    let area = monitor.work_area();
    let radius = WHEEL_RADIUS * monitor.scale_factor();
    wheel.set_position(PhysicalPosition::new(
        f64::from(area.position.x) + f64::from(area.size.width) / 2.0 - radius,
        f64::from(area.position.y) + f64::from(area.size.height) / 2.0 - radius,
    ))
}

fn set_logical_wheel_position(
    wheel: &WebviewWindow,
    point: LogicalPosition<f64>,
) -> tauri::Result<()> {
    #[cfg(target_os = "macos")]
    {
        let window = wheel.ns_window()?.cast::<objc2_app_kit::NSWindow>();
        let height = core_graphics::display::CGDisplay::main()
            .bounds()
            .size
            .height;
        // SAFETY: Logical wheel positions come from the native monitor or CLI on the main thread.
        unsafe {
            (*window)
                .setFrameTopLeftPoint(objc2_foundation::NSPoint::new(point.x, height - point.y))
        };
        Ok(())
    }
    #[cfg(not(target_os = "macos"))]
    wheel.set_position(point)
}

fn show_without_activation(wheel: &WebviewWindow) -> tauri::Result<()> {
    #[cfg(target_os = "macos")]
    {
        let window = wheel.ns_window()?.cast::<objc2_app_kit::NSWindow>();
        // SAFETY: The wheel owns this NSWindow and the drag event runs on the main thread.
        unsafe { (*window).orderFrontRegardless() };
        Ok(())
    }
    #[cfg(not(target_os = "macos"))]
    wheel.show()
}

pub fn cursor_position(app: &AppHandle) -> Option<Position> {
    #[cfg(target_os = "macos")]
    let position = {
        let _ = app;
        let (x, y) = os_adapter::cursor_position();
        Some(LogicalPosition::new(x, y).into())
    };
    #[cfg(not(target_os = "macos"))]
    let position = {
        #[cfg(target_os = "linux")]
        if os_adapter::is_wayland() {
            return None;
        }
        app.cursor_position().ok().map(Into::into)
    };
    position
}

pub fn hide_drag_wheel(app: &AppHandle, session: u64, unless_dropped: bool) -> tauri::Result<()> {
    let ended = app
        .state::<WheelState>()
        .lock()
        .unwrap_or_else(PoisonError::into_inner)
        .end_drag(session, unless_dropped);
    if !ended {
        return Ok(());
    }
    app.emit_to("wheel", "wheel:dismiss", ())?;
    let handle = app.clone();
    run_later(app, WHEEL_LEAVE, move || {
        // A wheel that opened meanwhile has another serial and stays.
        let serial = handle
            .state::<WheelState>()
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .serial;
        if serial != session {
            return;
        }
        if let Err(error) = window(&handle, "wheel").and_then(|wheel| wheel.hide()) {
            eprintln!("Could not hide the drag wheel: {error}");
        }
    });
    Ok(())
}

/// Runs a task on the main thread after a delay.
pub fn run_later(app: &AppHandle, delay: Duration, task: impl FnOnce() + Send + 'static) {
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(delay).await;
        let _ = app.run_on_main_thread(task);
    });
}

pub fn prepare_wheel_consent(app: &AppHandle, session: Option<u64>) -> Result<(), String> {
    let wheel = window(app, "wheel").map_err(|error| error.to_string())?;
    let Some(session) = session else {
        return set_wheel_input_region(&wheel, false).map_err(|error| error.to_string());
    };
    let state = app.state::<WheelState>();
    let state = state.lock().unwrap_or_else(PoisonError::into_inner);
    if !state
        .pending_drop
        .as_ref()
        .is_some_and(|pending| pending.session == session && pending.invocation.is_some())
    {
        return Err("This drag session has ended".into());
    }
    drop(state);
    wheel
        .set_focusable(true)
        .and_then(|()| wheel.set_focus())
        .map_err(|error| error.to_string())
}

pub fn close_drag_wheel(app: &AppHandle, session: u64) -> tauri::Result<()> {
    let state = app.state::<WheelState>();
    let mut state = state.lock().unwrap_or_else(PoisonError::into_inner);
    let closed = if state
        .pending_drop
        .as_ref()
        .is_some_and(|pending| pending.session == session)
    {
        state.clear();
        true
    } else {
        state.end_drag(session, false)
    };
    drop(state);
    if closed {
        window(app, "wheel")?.hide()?;
    }
    Ok(())
}

/// Shows the progress window with room for `content_height`, the height its page last measured.
pub fn update_hud(
    app: &AppHandle,
    count: usize,
    content_height: f64,
    reposition: bool,
) -> tauri::Result<()> {
    let hud = window(app, "hud")?;
    if count == 0 {
        return hud.hide();
    }
    let monitor = reposition.then(|| active_monitor(app, None)).flatten();
    let size = LogicalSize::new(HUD_WIDTH, hud_height(count, content_height));
    #[cfg(not(target_os = "windows"))]
    hud.set_size(size)?;
    if let Some(monitor) = monitor {
        let scale = monitor.scale_factor();
        let area = monitor.work_area();
        hud.set_position(PhysicalPosition::new(
            f64::from(area.position.x) + (f64::from(area.size.width) - HUD_WIDTH * scale) / 2.0,
            f64::from(area.position.y) + 12.0 * scale,
        ))?;
    }
    #[cfg(target_os = "windows")]
    fit_to_monitor(&hud, size)?;
    hud.show()
}

fn hud_height(count: usize, content_height: f64) -> f64 {
    // The page measures at most three jobs and scrolls the rest. Each needs under 130 pixels.
    let jobs = count.min(3) as f64;
    content_height.clamp(100.0 * jobs, 130.0 * jobs).ceil()
}

pub fn create_tray(app: &AppHandle) -> tauri::Result<()> {
    let version_info = MenuItem::with_id(
        app,
        "version_info",
        format!("Bergamotto v{}", env!("CARGO_PKG_VERSION")),
        false,
        None::<&str>,
    )?;
    let studio = MenuItem::with_id(app, "studio", "Open Action Studio", true, None::<&str>)?;
    let wheel = MenuItem::with_id(app, "wheel", "Test Radial Wheel", true, None::<&str>)?;
    let hook = MenuItem::with_id(
        app,
        "global-drag",
        crate::global_drag::menu_label(
            &app.state::<std::sync::Arc<bergamot_core::SettingsStore>>()
                .snapshot(),
        ),
        crate::global_drag::global_drag_supported(),
        None::<&str>,
    )?;
    let quit = MenuItem::with_id(app, "quit", "Quit Bergamotto", true, None::<&str>)?;
    let menu = Menu::with_items(app, &[&version_info, &studio, &wheel, &hook, &quit])?;
    app.manage(hook);
    let icon = tauri::include_image!("icons/tray-icon.png");
    TrayIconBuilder::with_id(TRAY_ID)
        // White on transparent, drawn in icons/tray-icon.svg. macOS recolors
        // template icons to match a light or dark menu bar.
        .icon(icon.clone())
        .icon_as_template(true)
        .menu(&menu)
        .tooltip("Bergamotto")
        .on_menu_event(|app, event| {
            let result = match event.id().as_ref() {
                "studio" => open_studio(app),
                "wheel" => show_wheel(app, Vec::new(), Vec::new(), None, WheelMode::AwaitDrop),
                "global-drag" => crate::global_drag::toggle(app)
                    .map_err(std::io::Error::other)
                    .map_err(Into::into),
                "quit" => {
                    app.state::<crate::jobs::Jobs>().quit(app);
                    return;
                }
                _ => return,
            };
            if let Err(error) = result {
                eprintln!("Tray action failed: {error}");
            }
        })
        .build(app)?;
    #[cfg(target_os = "windows")]
    follow_taskbar_theme(app.clone(), icon)?;
    Ok(())
}

/// Shows the tray icon in black on a light taskbar and in white on a dark one.
#[cfg(target_os = "windows")]
fn follow_taskbar_theme(app: AppHandle, icon: tauri::image::Image<'static>) -> std::io::Result<()> {
    os_adapter::taskbar::watch(move |light| {
        let Some(tray) = app.tray_by_id(TRAY_ID) else {
            return;
        };
        let mut rgba = icon.rgba().to_vec();
        if light {
            // Recolor only. The transparency stays as drawn.
            for pixel in rgba.as_chunks_mut::<4>().0 {
                pixel[..3].fill(0);
            }
        }
        let themed = tauri::image::Image::new_owned(rgba, icon.width(), icon.height());
        if let Err(error) = tray.set_icon(Some(themed)) {
            eprintln!("Could not update the tray icon: {error}");
        }
    })
}

#[cfg(test)]
mod tests {
    use super::{hud_height, WheelSession};
    use crate::commands::context;
    use bergamot_core::ActionInvocation;

    #[cfg(target_os = "linux")]
    #[test]
    fn transparent_wheel_margin_passes_pointer_input_to_the_window_underneath() {
        let region = super::wheel_input_region(420);
        assert!(region.contains_point(210, 210));
        assert!(region.contains_point(210, 48));
        assert!(region.contains_point(210, 404));
        for (x, y) in [(25, 30), (395, 30), (25, 395), (395, 395)] {
            assert!(!region.contains_point(x, y));
        }
    }

    fn invocation(file: &str) -> ActionInvocation {
        ActionInvocation {
            action_id: "convert".to_owned(),
            context: context(vec![file.to_owned()]).unwrap(),
            format: None,
        }
    }

    #[test]
    fn a_claim_uses_the_native_drop_and_survives_drag_timeouts() {
        let mut wheel = WheelSession::default();
        wheel.presentation.drag_session = Some(1);
        assert_eq!(wheel.record_drop(vec!["actual.png".into()]), Some(1));
        assert!(!wheel.end_drag(1, true));
        assert!(wheel.claim_drop(1, invocation("polled.png")).is_err());
        assert!(wheel.claim_drop(1, invocation("actual.png")).is_ok());
        assert!(!wheel.end_drag(1, false));
        assert!(wheel.claim_drop(1, invocation("actual.png")).is_err());
        assert!(wheel.take_invocation(1, invocation("other.png")).is_err());
        assert_eq!(
            wheel.take_invocation(1, invocation("actual.png")).unwrap(),
            invocation("actual.png")
        );
        assert!(wheel.take_invocation(1, invocation("actual.png")).is_err());
    }

    #[test]
    fn clearing_the_wheel_invalidates_claimed_drops() {
        let mut wheel = WheelSession::default();
        wheel.presentation.drag_session = Some(1);
        assert_eq!(wheel.record_drop(vec!["actual.png".into()]), Some(1));
        assert!(wheel.claim_drop(1, invocation("actual.png")).is_ok());
        wheel.clear();
        wheel.presentation.drag_session = Some(2);
        assert_eq!(wheel.record_drop(vec!["new.png".into()]), Some(2));
        assert!(wheel.take_invocation(1, invocation("actual.png")).is_err());
        assert!(!wheel.end_drag(1, false));
        assert!(wheel.end_drag(2, false));
    }

    #[test]
    fn the_hud_grows_for_long_errors_and_stops_at_three_jobs() {
        // Nothing measured yet, then a stale height left by jobs that are gone.
        assert_eq!(hud_height(1, 0.0), 100.0);
        assert_eq!(hud_height(1, 371.0), 130.0);
        // One error on two lines, and three errors at their full height.
        assert_eq!(hud_height(1, 101.2), 102.0);
        assert_eq!(hud_height(3, 370.8), 371.0);
        assert_eq!(hud_height(8, 370.8), 371.0);
    }
}
