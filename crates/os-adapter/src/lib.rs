//! Native global input polling and platform-independent drag debouncing.

pub mod autostart;
pub mod context_menu;
#[cfg(target_os = "windows")]
pub mod taskbar;

use std::path::PathBuf;
use std::sync::{Arc, Mutex, MutexGuard, PoisonError, Weak};
use std::time::{Duration, Instant};

#[cfg(target_os = "linux")]
mod linux;
#[cfg(target_os = "linux")]
pub use linux::is_wayland;
#[cfg(target_os = "linux")]
use linux::Poller;
#[cfg(target_os = "macos")]
mod macos;
#[cfg(target_os = "macos")]
pub use macos::cursor_position;
#[cfg(target_os = "macos")]
use macos::Poller;
#[cfg(target_os = "windows")]
mod windows;
#[cfg(target_os = "windows")]
use windows::Poller;

const MIN_DRAG_DISTANCE: f64 = 16.0;
const MIN_HOLD_TIME: Duration = Duration::from_millis(200);

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum ModifierKey {
    #[default]
    Shift,
    Ctrl,
    Alt,
    AltShift,
    CtrlShift,
    CtrlAlt,
}

#[derive(Clone, Debug, PartialEq)]
pub enum DragSessionEvent {
    DragStarted {
        files: Vec<PathBuf>,
        cursor_x: f64,
        cursor_y: f64,
    },
    DragModifierReleased,
    DragEnded,
}

/// A pointer sample in native screen units (logical points on macOS, pixels elsewhere).
#[derive(Clone, Copy, Debug)]
pub struct DragPoll {
    pub at: Instant,
    pub button_down: bool,
    pub modifier_down: bool,
    pub cursor_x: f64,
    pub cursor_y: f64,
}

impl DragPoll {
    pub fn new(
        at: Instant,
        button_down: bool,
        modifier_down: bool,
        cursor_x: f64,
        cursor_y: f64,
    ) -> Self {
        Self {
            at,
            button_down,
            modifier_down,
            cursor_x,
            cursor_y,
        }
    }
}

#[derive(Default)]
enum Phase {
    #[default]
    Idle,
    Pressed(DragPoll),
    Dragging,
    Cancelled,
}

#[derive(Default)]
pub struct DragStateMachine {
    phase: Phase,
}

impl DragStateMachine {
    /// `drag_files` is queried after debouncing. `None` means no eligible drag yet.
    /// An empty vector means a drag is eligible and paths will arrive through the drop target.
    pub fn update(
        &mut self,
        poll: DragPoll,
        drag_files: impl FnOnce() -> Option<Vec<PathBuf>>,
    ) -> Option<DragSessionEvent> {
        if !poll.button_down {
            return matches!(std::mem::take(&mut self.phase), Phase::Dragging)
                .then_some(DragSessionEvent::DragEnded);
        }

        let DragPoll {
            cursor_x, cursor_y, ..
        } = poll;
        match self.phase {
            Phase::Idle => self.phase = Phase::Pressed(poll),
            Phase::Pressed(press) if poll.modifier_down => {
                let distance = (cursor_x - press.cursor_x).hypot(cursor_y - press.cursor_y);
                if distance >= MIN_DRAG_DISTANCE
                    || poll.at.duration_since(press.at) >= MIN_HOLD_TIME
                {
                    let files = drag_files()?;
                    self.phase = Phase::Dragging;
                    return Some(DragSessionEvent::DragStarted {
                        files,
                        cursor_x,
                        cursor_y,
                    });
                }
            }
            Phase::Dragging if !poll.modifier_down => {
                self.phase = Phase::Cancelled;
                return Some(DragSessionEvent::DragModifierReleased);
            }
            _ => {}
        }
        None
    }

    fn suspend(&mut self, poll: DragPoll) {
        self.phase = if poll.button_down {
            Phase::Cancelled
        } else {
            Phase::Idle
        };
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
struct MonitorConfig {
    enabled: bool,
    modifier: ModifierKey,
    /// Each change starts a new generation, which invalidates queued events.
    generation: u64,
}

pub struct MonitorControl(Arc<Mutex<MonitorConfig>>);

impl Default for MonitorControl {
    fn default() -> Self {
        Self(Arc::new(Mutex::new(MonitorConfig {
            enabled: true,
            modifier: ModifierKey::default(),
            generation: 0,
        })))
    }
}

impl MonitorControl {
    /// Returns whether the configuration changed.
    pub fn configure(&self, enabled: bool, modifier: ModifierKey) -> bool {
        let mut config = lock(&self.0);
        if config.enabled == enabled && config.modifier == modifier {
            return false;
        }
        *config = MonitorConfig {
            enabled,
            modifier,
            generation: config.generation + 1,
        };
        true
    }

    pub fn accepts(&self, generation: u64) -> bool {
        lock(&self.0).generation == generation
    }

    pub fn start(
        &self,
        send: impl Fn(DragSessionEvent, u64) + Send + 'static,
    ) -> std::io::Result<()> {
        let control = Arc::downgrade(&self.0);
        std::thread::Builder::new()
            .name("global-shift-drag".into())
            .spawn(move || {
                if let Err(error) = monitor(control, send) {
                    eprintln!("Global Shift+Drag monitor stopped: {error}");
                }
            })?;
        Ok(())
    }
}

fn lock(config: &Mutex<MonitorConfig>) -> MutexGuard<'_, MonitorConfig> {
    config.lock().unwrap_or_else(PoisonError::into_inner)
}

type PollError = Box<dyn std::error::Error>;

trait NativePoller {
    fn poll(&mut self, modifier: ModifierKey) -> Result<DragPoll, PollError>;
    fn drag_files(&mut self) -> Option<Vec<PathBuf>>;

    fn interval(&self, button_down: bool) -> Duration {
        Duration::from_secs_f64(1.0 / if button_down { 60.0 } else { 30.0 })
    }
}

fn monitor(
    control: Weak<Mutex<MonitorConfig>>,
    send: impl Fn(DragSessionEvent, u64),
) -> Result<(), PollError> {
    let Some(mut poller) = Poller::new()? else {
        return Ok(());
    };
    let mut state = DragStateMachine::default();
    let mut previous = None;
    while let Some(control) = control.upgrade() {
        let MonitorConfig {
            enabled,
            modifier,
            generation,
        } = *lock(&control);
        drop(control);
        if !enabled {
            std::thread::sleep(poller.interval(false));
            continue;
        }
        let poll = poller.poll(modifier)?;
        if previous != Some(generation) {
            state.suspend(poll);
        } else if let Some(event) = state.update(poll, || poller.drag_files()) {
            send(event, generation);
        }
        previous = Some(generation);
        std::thread::sleep(
            poller
                .interval(poll.button_down)
                .saturating_sub(poll.at.elapsed()),
        );
    }
    Ok(())
}

#[cfg(test)]
mod tests;
