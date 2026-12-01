use std::future::Future;
use std::pin::Pin;
use std::sync::Arc;
use std::time::Duration;

use tokio::sync::mpsc;
use tokio_util::sync::CancellationToken;

use crate::descriptor::{
    ActionInvocation, ActionProgress, ActionResult, Cardinality, DragContext, ExecutorConfig,
    OutputMode,
};
use crate::executors::process::{self, StdoutPolicy};
use crate::executors::webhook::{
    KeyringSecretProvider, ResponseTarget, SecretProvider, WebhookExecutor,
};
use crate::executors::{ExecutionError, MAX_AGGREGATE_OUTPUT_BYTES};
use crate::registry::ActionRegistry;
use crate::staging::StagedFile;
use crate::{AppSettings, SettingsStore};

pub struct Dispatcher {
    registry: Arc<ActionRegistry>,
    webhook: WebhookExecutor,
    settings: Option<Arc<SettingsStore>>,
}

impl Dispatcher {
    pub fn new(registry: Arc<ActionRegistry>) -> Result<Self, ExecutionError> {
        Self::with_secret_provider(registry, Arc::new(KeyringSecretProvider))
    }

    pub fn with_secret_provider(
        registry: Arc<ActionRegistry>,
        secrets: Arc<dyn SecretProvider>,
    ) -> Result<Self, ExecutionError> {
        Ok(Self {
            registry,
            webhook: WebhookExecutor::new(secrets)?,
            settings: None,
        })
    }

    pub fn with_settings(mut self, settings: Arc<SettingsStore>) -> Self {
        self.settings = Some(settings);
        self
    }

    /// Runs one job for `single` or `batch`, and one job per file for `each`.
    /// The caller can drain progress concurrently. Dropping the receiver detaches it.
    /// A batch uses the first input as the basis for its staged filename.
    /// If a later job fails, files already committed by earlier jobs remain available.
    pub async fn dispatch(
        &self,
        invocation: &ActionInvocation,
        progress: mpsc::Sender<ActionProgress>,
        cancel: &CancellationToken,
    ) -> Result<ActionResult, ExecutionError> {
        let mut visited = Vec::new();
        self.dispatch_inner(invocation, progress, cancel, &mut visited)
            .await
    }

    fn dispatch_inner<'a>(
        &'a self,
        invocation: &'a ActionInvocation,
        progress: mpsc::Sender<ActionProgress>,
        cancel: &'a CancellationToken,
        visited: &'a mut Vec<String>,
    ) -> Pin<Box<dyn Future<Output = Result<ActionResult, ExecutionError>> + Send + 'a>> {
        Box::pin(async move {
            if cancel.is_cancelled() {
                return Err(ExecutionError::Cancelled);
            }
            let action = self
                .registry
                .get_action(&invocation.action_id)
                .ok_or_else(|| ExecutionError::ActionNotFound(invocation.action_id.clone()))?;
            if !action.matches(&invocation.context) {
                return Err(ExecutionError::ActionUnavailable(action.id));
            }

            let files = &invocation.context.files;
            let job_size = match action.matching.cardinality {
                Cardinality::Each => 1,
                Cardinality::Single | Cardinality::Batch => files.len(),
            };
            let jobs = files.chunks(job_size);
            let total = jobs.len();
            let mut result = ActionResult {
                action_id: action.id.clone(),
                completed: 0,
                output_files: Vec::new(),
                stdout: Vec::new(),
                stderr: Vec::new(),
                clipboard: None,
            };
            report_progress(&progress, &result, total, cancel).await;
            let mut text_output = Vec::new();
            let settings = self
                .settings
                .as_ref()
                .map_or_else(AppSettings::default, |store| store.snapshot());

            if let ExecutorConfig::Pipeline {
                steps,
                timeout_seconds,
            } = &action.executor
            {
                if steps.is_empty() {
                    return Err(ExecutionError::InvalidConfig(
                        "pipeline must contain at least one step".to_owned(),
                    ));
                }
                if *timeout_seconds == 0 {
                    return Err(ExecutionError::InvalidConfig(
                        "pipeline timeout must be greater than zero".to_owned(),
                    ));
                }
                if visited.contains(&action.id) {
                    return Err(ExecutionError::InvalidConfig(format!(
                        "cyclic pipeline reference involving {:?}",
                        action.id
                    )));
                }
                if visited.len() >= 16 {
                    return Err(ExecutionError::InvalidConfig(
                        "pipeline nesting depth exceeded".to_owned(),
                    ));
                }
                visited.push(action.id.clone());

                let timeout = Duration::from_secs(u64::from(*timeout_seconds));
                let pipeline_fut = async {
                    let retain_stdout = matches!(
                        action.output.mode,
                        OutputMode::Stdout | OutputMode::Clipboard
                    );
                    for job in jobs {
                        if cancel.is_cancelled() {
                            return Err(ExecutionError::Cancelled);
                        }
                        let mut current_files = job.to_vec();
                        let mut last_stdout = Vec::new();
                        let mut last_clipboard = None;
                        let mut last_output_files = Vec::new();

                        for step_id in steps {
                            let (step_tx, _) = mpsc::channel(1);
                            let step_invocation = ActionInvocation {
                                action_id: step_id.clone(),
                                context: DragContext {
                                    platform: invocation.context.platform,
                                    files: current_files.clone(),
                                },
                            };
                            let step_res = self
                                .dispatch_inner(&step_invocation, step_tx, cancel, visited)
                                .await?;
                            let retained_bytes = result
                                .stderr
                                .len()
                                .saturating_add(step_res.stderr.len())
                                .saturating_add(if retain_stdout {
                                    text_output.len().saturating_add(step_res.stdout.len())
                                } else {
                                    0
                                });
                            if retained_bytes > MAX_AGGREGATE_OUTPUT_BYTES as usize {
                                return Err(ExecutionError::OutputLimit {
                                    stream: "action output",
                                    limit: MAX_AGGREGATE_OUTPUT_BYTES,
                                });
                            }
                            result.stderr.extend(step_res.stderr);
                            last_stdout = step_res.stdout;
                            last_clipboard = step_res.clipboard;
                            if !step_res.output_files.is_empty() {
                                current_files = step_res.output_files.clone();
                                last_output_files = step_res.output_files;
                            }
                        }

                        result.output_files.extend(last_output_files);
                        if retain_stdout {
                            if !last_stdout.is_empty() {
                                text_output.extend(last_stdout);
                            } else if let Some(clip) = last_clipboard {
                                text_output.extend(clip.into_bytes());
                            }
                        }
                        result.completed += 1;
                        report_progress(&progress, &result, total, cancel).await;
                    }
                    Ok(())
                };

                let outcome = tokio::time::timeout(timeout, pipeline_fut).await;
                visited.pop();
                match outcome {
                    Ok(res) => res?,
                    Err(_) => return Err(ExecutionError::TimedOut(*timeout_seconds)),
                }
            } else {
                for job in jobs {
                    if cancel.is_cancelled() {
                        return Err(ExecutionError::Cancelled);
                    }
                    let staged = if action.output.mode == OutputMode::File {
                        Some(StagedFile::new(&job[0], &action.output)?)
                    } else {
                        None
                    };
                    let retain_stdout = matches!(
                        action.output.mode,
                        OutputMode::Stdout | OutputMode::Clipboard
                    );
                    let output = match &action.executor {
                        ExecutorConfig::Webhook { .. } => {
                            let target = match staged.as_ref() {
                                Some(staged) => ResponseTarget::File(staged.path()),
                                None if matches!(
                                    action.output.mode,
                                    OutputMode::Stdout | OutputMode::Clipboard
                                ) =>
                                {
                                    ResponseTarget::Capture
                                }
                                None => ResponseTarget::Discard,
                            };
                            self.webhook
                                .execute_with_response(&action.executor, job, target, cancel)
                                .await?
                        }
                        _ => {
                            let path = staged.as_ref().map(StagedFile::path);
                            process::execute_with_settings_and_policy(
                                &action.executor,
                                job,
                                path,
                                cancel,
                                &settings,
                                if retain_stdout {
                                    StdoutPolicy::Capture
                                } else {
                                    StdoutPolicy::Discard
                                },
                            )
                            .await?
                        }
                    };
                    if cancel.is_cancelled() {
                        return Err(ExecutionError::Cancelled);
                    }
                    let retained_output_bytes = result
                        .stderr
                        .len()
                        .saturating_add(output.stderr.len())
                        .saturating_add(if retain_stdout {
                            text_output.len().saturating_add(output.stdout.len())
                        } else {
                            0
                        });
                    if retained_output_bytes > MAX_AGGREGATE_OUTPUT_BYTES as usize {
                        return Err(ExecutionError::OutputLimit {
                            stream: "action output",
                            limit: MAX_AGGREGATE_OUTPUT_BYTES,
                        });
                    }

                    if let Some(staged) = staged {
                        if cancel.is_cancelled() {
                            return Err(ExecutionError::Cancelled);
                        }
                        result.output_files.push(staged.commit()?);
                    }
                    if retain_stdout {
                        text_output.extend(output.stdout);
                    }
                    result.stderr.extend(output.stderr);
                    result.completed += 1;
                    report_progress(&progress, &result, total, cancel).await;
                }
            }

            match action.output.mode {
                OutputMode::Stdout => result.stdout = text_output,
                OutputMode::Clipboard => {
                    result.clipboard = Some(String::from_utf8_lossy(&text_output).into_owned());
                }
                _ => {}
            }
            Ok(result)
        })
    }
}

async fn report_progress(
    progress: &mpsc::Sender<ActionProgress>,
    result: &ActionResult,
    total: usize,
    cancel: &CancellationToken,
) {
    let event = ActionProgress {
        action_id: result.action_id.clone(),
        completed: result.completed,
        total,
    };
    tokio::select! {
        _ = progress.send(event) => {},
        _ = cancel.cancelled() => {},
    }
}
