use std::collections::{BTreeMap, HashMap};
use std::future::Future;
use std::pin::Pin;
use std::sync::Arc;
use std::time::Duration;

use tokio::sync::mpsc;
use tokio_util::sync::CancellationToken;

use crate::descriptor::{
    ActionDescriptor, ActionInvocation, ActionProgress, ActionResult, Cardinality, DragContext,
    ExecutorConfig, OutputMode, Platform,
};
use crate::executors::process::{self, StdoutPolicy};
use crate::executors::webhook::{ResponseTarget, WebhookExecutor};
use crate::executors::{ExecutionError, MAX_AGGREGATE_OUTPUT_BYTES};
use crate::registry::ActionRegistry;
use crate::staging::StagedFile;
use crate::{AppSettings, KeyringSecretStore, SettingsStore};

const MAX_NESTED_PIPELINES: usize = 16;

pub struct Dispatcher {
    registry: Arc<ActionRegistry>,
    webhook: WebhookExecutor,
    settings: Option<Arc<SettingsStore>>,
}

impl Dispatcher {
    pub fn new(registry: Arc<ActionRegistry>) -> Result<Self, ExecutionError> {
        Ok(Self {
            registry,
            webhook: WebhookExecutor::new(Arc::new(KeyringSecretStore))?,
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
        if cancel.is_cancelled() {
            return Err(ExecutionError::Cancelled);
        }
        let run = Run {
            actions: self
                .registry
                .list_actions()
                .into_iter()
                .map(|action| (action.id.clone(), action))
                .collect(),
            settings: self
                .settings
                .as_ref()
                .map_or_else(AppSettings::default, |store| store.snapshot()),
        };
        run.check_pipeline(invocation, cancel).await?;
        self.dispatch_inner(&run, invocation, progress, cancel)
            .await
    }

    fn dispatch_inner<'a>(
        &'a self,
        run: &'a Run,
        invocation: &'a ActionInvocation,
        progress: mpsc::Sender<ActionProgress>,
        cancel: &'a CancellationToken,
    ) -> Pin<Box<dyn Future<Output = Result<ActionResult, ExecutionError>> + Send + 'a>> {
        Box::pin(async move {
            if cancel.is_cancelled() {
                return Err(ExecutionError::Cancelled);
            }
            let action = run.action(&invocation.action_id)?.clone();
            if !action.matches(&invocation.context) {
                return Err(ExecutionError::ActionUnavailable(action.id));
            }
            let action = action
                .with_format(invocation.format.as_deref())
                .ok_or_else(|| {
                    ExecutionError::InvalidConfig("the action does not offer this format".into())
                })?;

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
                clipboard: None,
            };
            report_progress(&progress, &result, total, cancel).await;
            let mut text_output = Vec::new();

            if let ExecutorConfig::Pipeline {
                steps,
                timeout_seconds,
            } = &action.executor
            {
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
                        let mut last_output_files = Vec::new();

                        for (index, step_id) in steps.iter().enumerate() {
                            let (step_tx, _) = mpsc::channel(1);
                            let step_invocation = ActionInvocation {
                                action_id: step_id.clone(),
                                context: DragContext {
                                    platform: invocation.context.platform,
                                    files: current_files.clone(),
                                },
                                format: None,
                            };
                            let step_res = self
                                .dispatch_inner(run, &step_invocation, step_tx, cancel)
                                .await?;
                            let text = if retain_stdout && index + 1 == steps.len() {
                                step_res
                                    .clipboard
                                    .map(String::into_bytes)
                                    .unwrap_or(step_res.stdout)
                            } else {
                                Vec::new()
                            };
                            check_output_size(text_output.len() + text.len())?;
                            text_output.extend(text);
                            if !step_res.output_files.is_empty() {
                                current_files = step_res.output_files.clone();
                                last_output_files = step_res.output_files;
                            }
                        }

                        if action.output.mode == OutputMode::File && last_output_files.is_empty() {
                            return Err(ExecutionError::InvalidConfig(
                                "Pipeline expected a file, but no step produced one".into(),
                            ));
                        }
                        result.output_files.extend(last_output_files);
                        result.completed += 1;
                        report_progress(&progress, &result, total, cancel).await;
                    }
                    Ok(())
                };

                let outcome = tokio::time::timeout(timeout, pipeline_fut).await;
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
                            let output = self
                                .webhook
                                .execute(&action.executor, job, target, cancel)
                                .await?;
                            if let Some(staged) =
                                staged.as_ref().filter(|_| action.output.overwrite_original)
                            {
                                if std::fs::metadata(staged.path())?.len() == 0 {
                                    return Err(ExecutionError::Webhook(
                                        "the response was empty, so the original file was kept"
                                            .into(),
                                    ));
                                }
                            }
                            output
                        }
                        _ => {
                            let path = staged.as_ref().map(StagedFile::path);
                            process::execute(
                                &action.executor,
                                job,
                                path,
                                cancel,
                                &run.settings,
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
                    if retain_stdout {
                        check_output_size(text_output.len() + output.stdout.len())?;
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
                    result.completed += 1;
                    report_progress(&progress, &result, total, cancel).await;
                }
            }

            match action.output.mode {
                OutputMode::Stdout => result.stdout = text_output,
                OutputMode::Clipboard => {
                    let text = String::from_utf8_lossy(&text_output);
                    check_output_size(text.len())?;
                    result.clipboard = Some(text.into_owned());
                }
                _ => {}
            }
            Ok(result)
        })
    }
}

/// The actions and settings as they were when a dispatch started, so that a reload cannot change
/// a pipeline between two of its steps.
struct Run {
    actions: HashMap<String, ActionDescriptor>,
    settings: AppSettings,
}

impl Run {
    fn action(&self, id: &str) -> Result<&ActionDescriptor, ExecutionError> {
        self.actions
            .get(id)
            .ok_or_else(|| ExecutionError::ActionNotFound(id.to_owned()))
    }

    /// Rejects a pipeline that cannot finish before its first step changes any file.
    /// Whether a step accepts the files of the step before it is known only while it runs.
    async fn check_pipeline(
        &self,
        invocation: &ActionInvocation,
        cancel: &CancellationToken,
    ) -> Result<(), ExecutionError> {
        let root = self.action(&invocation.action_id)?;
        if !matches!(root.executor, ExecutorConfig::Pipeline { .. }) {
            return Ok(());
        }
        let mut depths = BTreeMap::new();
        self.check_steps(
            &root.id,
            invocation.context.platform,
            &mut Vec::new(),
            &mut depths,
        )?;
        for id in depths.into_keys() {
            // A step runs with its first format.
            if let Some(step) = self.action(id)?.clone().with_format(None) {
                let has_output = step.output.mode == OutputMode::File;
                process::preflight(&step.executor, has_output, &self.settings, cancel).await?;
            }
        }
        Ok(())
    }

    /// Returns how many pipelines are nested in the action, and keeps it in `depths`.
    fn check_steps<'a>(
        &'a self,
        id: &'a str,
        platform: Platform,
        parents: &mut Vec<&'a str>,
        depths: &mut BTreeMap<&'a str, usize>,
    ) -> Result<usize, ExecutionError> {
        if parents.contains(&id) {
            return Err(ExecutionError::InvalidConfig(format!(
                "cyclic pipeline reference involving {id:?}"
            )));
        }
        let depth = if let Some(depth) = depths.get(id) {
            *depth
        } else {
            let action = self.action(id)?;
            if !action.enabled || !action.platforms.contains(&platform) {
                return Err(ExecutionError::ActionUnavailable(id.to_owned()));
            }
            let mut depth = 0;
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
                parents.push(id);
                for step in steps {
                    depth = depth.max(self.check_steps(step, platform, parents, depths)?);
                }
                parents.pop();
                depth += 1;
            }
            depths.insert(id, depth);
            depth
        };
        if parents.len() + depth > MAX_NESTED_PIPELINES {
            return Err(ExecutionError::InvalidConfig(
                "pipeline nesting depth exceeded".to_owned(),
            ));
        }
        Ok(depth)
    }
}

fn check_output_size(text: usize) -> Result<(), ExecutionError> {
    if text > MAX_AGGREGATE_OUTPUT_BYTES as usize {
        return Err(ExecutionError::OutputLimit {
            stream: "action output",
            limit: MAX_AGGREGATE_OUTPUT_BYTES,
        });
    }
    Ok(())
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
