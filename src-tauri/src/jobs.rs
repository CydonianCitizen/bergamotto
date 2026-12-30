use std::sync::{Arc, Mutex, PoisonError};
use std::time::Duration;

use bergamot_core::{
    ActionInvocation, ActionProgress, CancellationToken, Dispatcher, ExecutionError,
};
use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager, State};
use tauri_plugin_clipboard_manager::ClipboardExt;
use tokio::sync::mpsc;
use uuid::Uuid;

const RETAINED_OUTPUT_JOBS: usize = 8;

#[derive(Clone, Copy, PartialEq, Serialize)]
#[serde(rename_all = "lowercase")]
enum Status {
    Running,
    Cancelling,
    Succeeded,
    Cancelled,
    Failed,
}

impl Status {
    fn active(self) -> bool {
        matches!(self, Self::Running | Self::Cancelling)
    }
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct JobProgress {
    job_id: String,
    label: String,
    #[serde(flatten)]
    progress: ActionProgress,
    fraction: f64,
    status: Status,
    message: String,
    has_output: bool,
    show_in_hud: bool,
}

struct Job {
    update: JobProgress,
    cancel: CancellationToken,
    output: Vec<u8>,
}

#[derive(Default)]
struct JobList {
    entries: Vec<Job>,
    revision: u64,
    quitting: bool,
    hud_height: f64,
}

#[derive(Default)]
pub struct Jobs(Mutex<JobList>);

#[derive(Serialize, Clone)]
pub struct JobSnapshot {
    revision: u64,
    jobs: Vec<JobProgress>,
}

impl JobList {
    fn snapshot(&self) -> JobSnapshot {
        JobSnapshot {
            revision: self.revision,
            jobs: self
                .entries
                .iter()
                .rev()
                .map(|job| job.update.clone())
                .collect(),
        }
    }

    fn publish(&mut self, app: &AppHandle, resize: bool, reposition: bool) {
        self.revision += 1;
        let _ = app.emit_to("hud", "jobs:updated", self.snapshot());
        if resize {
            self.update_hud(app, reposition);
        }
    }

    fn update_hud(&self, app: &AppHandle, reposition: bool) {
        let visible = self
            .entries
            .iter()
            .filter(|job| job.update.show_in_hud)
            .count();
        if let Err(error) = crate::windows::update_hud(app, visible, self.hud_height, reposition) {
            eprintln!("Could not update the progress HUD: {error}");
        }
    }

    fn trim_output_history(&mut self, newest_id: &str) -> bool {
        let count = self
            .entries
            .iter()
            .filter(|job| job.update.has_output)
            .count();
        if count <= RETAINED_OUTPUT_JOBS {
            return false;
        }
        let oldest = self
            .entries
            .iter()
            .position(|job| job.update.has_output && job.update.job_id != newest_id);
        oldest.is_some_and(|index| self.entries.remove(index).update.show_in_hud)
    }
}

impl Jobs {
    pub fn quit(&self, app: &AppHandle) {
        let mut list = self.0.lock().unwrap_or_else(PoisonError::into_inner);
        list.quitting = true;
        if !list.entries.iter().any(|job| job.update.status.active()) {
            drop(list);
            app.exit(0);
            return;
        }
        for job in &mut list.entries {
            if job.update.status.active() {
                job.update.status = Status::Cancelling;
                job.update.message = "Cancelling…".to_owned();
                job.cancel.cancel();
            }
        }
        list.publish(app, false, false);
    }
}

pub fn start(
    app: AppHandle,
    dispatcher: Arc<Dispatcher>,
    invocation: ActionInvocation,
    label: String,
    total: usize,
) -> Result<String, String> {
    let job_id = Uuid::new_v4().to_string();
    let cancel = CancellationToken::new();
    let update = JobProgress {
        job_id: job_id.clone(),
        label,
        progress: ActionProgress {
            action_id: invocation.action_id.clone(),
            completed: 0,
            total,
        },
        fraction: 0.0,
        status: Status::Running,
        message: "Starting…".to_owned(),
        has_output: false,
        show_in_hud: true,
    };
    {
        let jobs = app.state::<Jobs>();
        let mut list = jobs.0.lock().unwrap_or_else(PoisonError::into_inner);
        if list.quitting {
            return Err("Bergamotto is quitting".into());
        }
        let reposition = !list.entries.iter().any(|job| job.update.status.active());
        list.entries.push(Job {
            update,
            cancel: cancel.clone(),
            output: Vec::new(),
        });
        list.publish(&app, true, reposition);
    }

    tauri::async_runtime::spawn(run(app, dispatcher, invocation, job_id.clone(), cancel));
    Ok(job_id)
}

async fn run(
    app: AppHandle,
    dispatcher: Arc<Dispatcher>,
    invocation: ActionInvocation,
    job_id: String,
    cancel: CancellationToken,
) {
    let (sender, mut receiver) = mpsc::channel(8);
    let mut dispatch = std::pin::pin!(dispatcher.dispatch(&invocation, sender, &cancel));
    let outcome = loop {
        tokio::select! {
            biased;
            Some(progress) = receiver.recv() => {
                let app = app.clone();
                let job_id = job_id.clone();
                let _ = app.clone().run_on_main_thread(move || {
                    change_job(&app, &job_id, |job| {
                        let update = &mut job.update;
                        update.fraction = progress.completed as f64 / progress.total.max(1) as f64;
                        if update.status == Status::Running {
                            update.message = format!("{} of {} complete", progress.completed, progress.total);
                        }
                        update.progress = progress;
                    });
                });
            }
            outcome = &mut dispatch => break outcome,
        }
    };

    let finish_app = app.clone();
    let _ = app.run_on_main_thread(move || {
        let mut output = Vec::new();
        let (status, message, completed) = match outcome {
            Ok(result) => {
                output = result.stdout;
                let copied = result.clipboard.filter(|text| !text.is_empty());
                match copied
                    .map(|text| finish_app.clipboard().write_text(text))
                    .transpose()
                {
                    Ok(copied) => (
                        Status::Succeeded,
                        if copied.is_some() {
                            "Copied to clipboard"
                        } else {
                            "Completed"
                        }
                        .to_owned(),
                        Some(result.completed),
                    ),
                    Err(error) => (
                        Status::Failed,
                        format!("Clipboard: {error}"),
                        Some(result.completed),
                    ),
                }
            }
            Err(ExecutionError::Cancelled) => (Status::Cancelled, "Cancelled".to_owned(), None),
            Err(error) => (Status::Failed, error.to_string(), None),
        };
        let has_output = !output.is_empty();
        change_job(&finish_app, &job_id, |job| {
            job.output = output;
            let update = &mut job.update;
            update.has_output = has_output;
            update.status = status;
            update.message = message;
            if let Some(completed) = completed {
                update.progress.completed = completed;
                update.fraction = 1.0;
            }
        });
        let should_exit = {
            let jobs = finish_app.state::<Jobs>();
            let list = jobs.0.lock().unwrap_or_else(PoisonError::into_inner);
            list.quitting && !list.entries.iter().any(|job| job.update.status.active())
        };
        if should_exit {
            finish_app.exit(0);
        } else if status != Status::Failed {
            tauri::async_runtime::spawn(async move {
                tokio::time::sleep(Duration::from_millis(2500)).await;
                let app = finish_app.clone();
                let _ = finish_app.run_on_main_thread(move || hide_completed_job(&app, &job_id));
            });
        }
    });
}

fn change_job(app: &AppHandle, id: &str, change: impl FnOnce(&mut Job)) {
    let jobs = app.state::<Jobs>();
    let mut list = jobs.0.lock().unwrap_or_else(PoisonError::into_inner);
    if let Some(job) = list.entries.iter_mut().find(|job| job.update.job_id == id) {
        let had_output = job.update.has_output;
        change(job);
        let resize = !had_output && job.update.has_output && list.trim_output_history(id);
        list.publish(app, resize, false);
    }
}

fn hide_completed_job(app: &AppHandle, id: &str) {
    let jobs = app.state::<Jobs>();
    let mut list = jobs.0.lock().unwrap_or_else(PoisonError::into_inner);
    let Some(index) = list.entries.iter().position(|job| job.update.job_id == id) else {
        return;
    };
    if list.entries[index].update.has_output {
        list.entries[index].update.show_in_hud = false;
    } else {
        list.entries.remove(index);
    }
    list.publish(app, true, false);
}

#[tauri::command]
pub fn cancel_job(app: AppHandle, jobs: State<'_, Jobs>, job_id: String) -> Result<(), String> {
    let mut list = jobs.0.lock().unwrap_or_else(PoisonError::into_inner);
    let Some(job) = list
        .entries
        .iter_mut()
        .find(|job| job.update.job_id == job_id)
    else {
        return Ok(());
    };
    if job.update.status.active() {
        job.cancel.cancel();
        job.update.status = Status::Cancelling;
        job.update.message = "Cancelling…".to_owned();
        list.publish(&app, false, false);
    }
    Ok(())
}

#[tauri::command]
pub fn dismiss_job(app: AppHandle, jobs: State<'_, Jobs>, job_id: String) {
    let mut list = jobs.0.lock().unwrap_or_else(PoisonError::into_inner);
    let old_len = list.entries.len();
    list.entries
        .retain(|job| job.update.job_id != job_id || job.update.status.active());
    if old_len != list.entries.len() {
        list.publish(&app, true, false);
    }
}

/// Fits the progress window to the height its page measured, in logical pixels.
#[tauri::command]
pub fn resize_hud(app: AppHandle, jobs: State<'_, Jobs>, height: f64) {
    let mut list = jobs.0.lock().unwrap_or_else(PoisonError::into_inner);
    list.hud_height = height;
    list.update_hud(&app, false);
}

#[tauri::command]
pub fn job_snapshot(jobs: State<'_, Jobs>) -> JobSnapshot {
    jobs.0
        .lock()
        .unwrap_or_else(PoisonError::into_inner)
        .snapshot()
}

#[tauri::command]
pub fn job_output(jobs: State<'_, Jobs>, job_id: String) -> Result<String, String> {
    let list = jobs.0.lock().unwrap_or_else(PoisonError::into_inner);
    list.entries
        .iter()
        .find(|job| job.update.job_id == job_id)
        .map(|job| String::from_utf8_lossy(&job.output).into_owned())
        .ok_or_else(|| "This job is no longer available.".to_owned())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn output_history_keeps_the_just_completed_job_and_trims_older_results() {
        let mut list = JobList::default();
        for index in 0..=RETAINED_OUTPUT_JOBS {
            list.entries.push(Job {
                update: JobProgress {
                    job_id: index.to_string(),
                    label: "Action".into(),
                    progress: ActionProgress {
                        action_id: "action".into(),
                        completed: 1,
                        total: 1,
                    },
                    fraction: 1.0,
                    status: Status::Succeeded,
                    message: "Completed".into(),
                    has_output: true,
                    show_in_hud: true,
                },
                cancel: CancellationToken::new(),
                output: vec![b'x'],
            });
        }

        assert!(list.trim_output_history("0"));
        assert_eq!(list.entries.len(), RETAINED_OUTPUT_JOBS);
        assert!(list.entries.iter().any(|entry| entry.update.job_id == "0"));
        assert!(!list.entries.iter().any(|entry| entry.update.job_id == "1"));
    }
}
