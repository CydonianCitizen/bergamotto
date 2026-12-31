use std::collections::{BTreeMap, HashSet};
use std::fs;
use std::io;
use std::path::{Path, PathBuf};
use std::sync::{Arc, LazyLock, Mutex, MutexGuard, PoisonError, RwLock, RwLockReadGuard, Weak};

use jsonschema::Validator;
use notify::event::{AccessKind, AccessMode};
use notify::{Config, EventKind, RecommendedWatcher, RecursiveMode, Watcher};
use serde::Serialize;
use serde_json::Value;

use crate::descriptor::{ActionDescriptor, DragContext, ExecutorConfig, OutputMode, FORMAT_ARGS};

mod packs;
pub use packs::{PackCollision, PackPreview};

const STARTER_PACK: &[(&str, &[u8])] = &[
    (
        "ffmpeg-compress.json",
        include_bytes!("../../../shared/starter-pack/ffmpeg-compress.json"),
    ),
    (
        "ffmpeg-convert.json",
        include_bytes!("../../../shared/starter-pack/ffmpeg-convert.json"),
    ),
    (
        "ffmpeg-convert-audio.json",
        include_bytes!("../../../shared/starter-pack/ffmpeg-convert-audio.json"),
    ),
    (
        "ffmpeg-extract-audio.json",
        include_bytes!("../../../shared/starter-pack/ffmpeg-extract-audio.json"),
    ),
    (
        "imagemagick-convert.json",
        include_bytes!("../../../shared/starter-pack/imagemagick-convert.json"),
    ),
    (
        "imagemagick-webp.json",
        include_bytes!("../../../shared/starter-pack/imagemagick-webp.json"),
    ),
    (
        "sha256-checksum.json",
        include_bytes!("../../../shared/starter-pack/sha256-checksum.json"),
    ),
    (
        "zip-files.json",
        include_bytes!("../../../shared/starter-pack/zip-files.json"),
    ),
    (
        "unzip-files.json",
        include_bytes!("../../../shared/starter-pack/unzip-files.json"),
    ),
    (
        "webhook-upload.json",
        include_bytes!("../../../shared/starter-pack/webhook-upload.json"),
    ),
];

static SCHEMA_VALIDATOR: LazyLock<Validator> = LazyLock::new(|| {
    let schema = serde_json::from_str(include_str!("../../../shared/schemas/action.schema.json"))
        .expect("the embedded action schema is JSON");
    jsonschema::options()
        .should_validate_formats(true)
        .build(&schema)
        .expect("the embedded action schema is valid")
});

#[derive(Debug, thiserror::Error)]
pub enum RegistryError {
    #[error("I/O error: {0}")]
    Io(#[from] io::Error),
    #[error("invalid JSON manifest: {0}")]
    Json(#[from] serde_json::Error),
    #[error("manifest failed schema validation: {0}")]
    InvalidManifest(String),
    #[error("action `{0}` was not found")]
    NotFound(String),
    #[error("action `{0}` already exists")]
    AlreadyExists(String),
    #[error("Action `{0}` changed on disk. Reload it and try again.")]
    Conflict(String),
    #[error(
        "Actions changed since preview. Review the refreshed conflicts before importing again."
    )]
    StalePreview,
    #[error("multiple manifests use action id `{0}")]
    DuplicateId(String),
    #[error("file watcher failed: {0}")]
    Watcher(String),
    #[error("manifest changes could not be rolled back after {original}: {rollback}")]
    PackRollback { original: String, rollback: String },
}

#[derive(Default)]
struct RegistryState {
    actions: BTreeMap<String, ActionDescriptor>,
    files: BTreeMap<String, PathBuf>,
    duplicate_ids: HashSet<String>,
    diagnostics: Vec<String>,
    watcher_errors: Vec<String>,
}

#[derive(Serialize)]
pub struct ActionSnapshot {
    pub actions: Vec<ActionDescriptor>,
    pub diagnostics: Vec<String>,
}

pub struct ActionRegistry {
    actions_dir: PathBuf,
    state: Arc<RwLock<RegistryState>>,
    operation_lock: Arc<Mutex<()>>,
    _watcher: RecommendedWatcher,
}

impl ActionRegistry {
    pub fn open(path: impl AsRef<Path>) -> Result<Self, RegistryError> {
        Self::open_with_reload_handler(path, || {})
    }

    /// Calls the handler after a watcher event refreshes the registry for a JSON path.
    pub fn open_with_reload_handler(
        path: impl AsRef<Path>,
        on_reload: impl Fn() + Send + 'static,
    ) -> Result<Self, RegistryError> {
        let is_new = !path.as_ref().exists();
        fs::create_dir_all(&path)?;
        let actions_dir = fs::canonicalize(path)?;
        // An existing directory belongs to the user, even if it is empty.
        if is_new {
            for (filename, contents) in STARTER_PACK {
                crate::write_atomic(&actions_dir.join(filename), contents, false)?;
            }
        }

        let state = Arc::new(RwLock::new(RegistryState::default()));
        let operation_lock = Arc::new(Mutex::new(()));
        let mut watcher = create_watcher(
            &actions_dir,
            Arc::downgrade(&state),
            Arc::downgrade(&operation_lock),
            on_reload,
        )?;
        watcher
            .watch(&actions_dir, RecursiveMode::NonRecursive)
            .map_err(|error| RegistryError::Watcher(error.to_string()))?;

        let registry = Self {
            actions_dir,
            state,
            operation_lock,
            _watcher: watcher,
        };
        {
            let _guard = registry.lock();
            registry.refresh_locked()?;
        }
        Ok(registry)
    }

    // A panic cannot leave the state half-written, because each scan replaces it as a whole.
    fn lock(&self) -> MutexGuard<'_, ()> {
        self.operation_lock
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
    }

    fn state(&self) -> RwLockReadGuard<'_, RegistryState> {
        self.state.read().unwrap_or_else(PoisonError::into_inner)
    }

    pub fn parse_manifest(manifest: &str) -> Result<ActionDescriptor, RegistryError> {
        let value: Value = serde_json::from_str(manifest)?;
        validate_manifest_value(&value)?;
        Ok(serde_json::from_value(value)?)
    }

    pub fn get_action(&self, id: &str) -> Option<ActionDescriptor> {
        self.state().actions.get(id).cloned()
    }

    pub fn list_actions(&self) -> Vec<ActionDescriptor> {
        self.state().actions.values().cloned().collect()
    }

    /// Returns every action in wheel order, plus the current manifest problems.
    pub fn snapshot(&self) -> ActionSnapshot {
        let state = self.state();
        let mut actions: Vec<_> = state.actions.values().cloned().collect();
        actions.sort_by(crate::matcher::wheel_order);
        ActionSnapshot {
            actions,
            diagnostics: state
                .diagnostics
                .iter()
                .chain(&state.watcher_errors)
                .cloned()
                .collect(),
        }
    }

    pub fn available_actions(&self, context: &DragContext) -> Vec<ActionDescriptor> {
        crate::matcher::available_actions(&self.list_actions(), context)
    }

    /// Replaces a saved action only if its current contents match the editor's snapshot.
    pub fn save_action_if_unchanged(
        &self,
        action: &ActionDescriptor,
        expected: &ActionDescriptor,
    ) -> Result<(), RegistryError> {
        let _guard = self.lock();
        self.save_action_locked(action, Some(expected))
    }

    /// Deletes a saved action only if its current contents match the editor's snapshot.
    pub fn delete_action_if_unchanged(
        &self,
        expected: &ActionDescriptor,
    ) -> Result<(), RegistryError> {
        let id = expected.id.as_str();
        let _guard = self.lock();
        self.refresh_locked()?;
        let state = self.state();
        if state.duplicate_ids.contains(id) {
            return Err(RegistryError::DuplicateId(id.to_owned()));
        }
        let file_path = state
            .files
            .get(id)
            .cloned()
            .ok_or_else(|| RegistryError::NotFound(id.to_owned()))?;
        drop(state);

        let current = fs::read_to_string(&file_path)?;
        if Self::parse_manifest(&current)? != *expected {
            return Err(RegistryError::Conflict(id.to_owned()));
        }
        fs::remove_file(file_path)?;
        self.refresh_locked()?;
        Ok(())
    }

    pub fn duplicate_action(
        &self,
        source_id: &str,
        new_id: impl Into<String>,
    ) -> Result<ActionDescriptor, RegistryError> {
        let new_id = new_id.into();
        let _guard = self.lock();
        self.refresh_locked()?;
        let state = self.state();
        if state.duplicate_ids.contains(source_id) {
            return Err(RegistryError::DuplicateId(source_id.to_owned()));
        }
        let mut action = state
            .actions
            .get(source_id)
            .cloned()
            .ok_or_else(|| RegistryError::NotFound(source_id.to_owned()))?;
        drop(state);
        action.id = new_id;
        self.save_action_locked(&action, None)?;
        Ok(action)
    }

    /// Saves a new action. An action with the same id is never replaced.
    pub fn create_action(&self, action: &ActionDescriptor) -> Result<(), RegistryError> {
        let _guard = self.lock();
        self.save_action_locked(action, None)
    }

    pub fn import_action(&self, manifest: &str) -> Result<ActionDescriptor, RegistryError> {
        let action = Self::parse_manifest(manifest)?;
        self.create_action(&action)?;
        Ok(action)
    }

    pub fn next_duplicate_id(source_id: &str) -> String {
        let prefix = source_id
            .get(..source_id.len().min(100))
            .unwrap_or(source_id)
            .trim_end_matches(['-', '.', '_']);
        format!(
            "{prefix}.copy-{}",
            &uuid::Uuid::new_v4().simple().to_string()[..12]
        )
    }

    pub fn reorder_actions(&self, ordered_ids: &[String]) -> Result<(), RegistryError> {
        let _guard = self.lock();
        self.refresh_locked()?;

        let state = self.state();
        let mut changed = Vec::new();
        let mut seen = HashSet::new();
        for (index, id) in ordered_ids.iter().enumerate() {
            if state.duplicate_ids.contains(id) || !seen.insert(id) {
                return Err(RegistryError::DuplicateId(id.clone()));
            }
            let action = state
                .actions
                .get(id)
                .ok_or_else(|| RegistryError::NotFound(id.clone()))?;
            if action.sort_order != Some(index as i32) {
                let mut next = action.clone();
                next.sort_order = Some(index as i32);
                changed.push(next);
            }
        }
        if changed.is_empty() {
            return Ok(());
        }
        self.publish_manifests_locked(&changed, state)
    }

    /// Replaces the `expected` action, or creates a new action if there is none.
    fn save_action_locked(
        &self,
        action: &ActionDescriptor,
        expected: Option<&ActionDescriptor>,
    ) -> Result<(), RegistryError> {
        validate_manifest_value(&serde_json::to_value(action)?)?;
        validate_output_formats(action)?;

        self.refresh_locked()?;
        let state = self.state();
        if state.duplicate_ids.contains(&action.id) {
            return Err(RegistryError::DuplicateId(action.id.clone()));
        }
        let saved = state.actions.get(&action.id);
        if saved != expected {
            return Err(if expected.is_some() {
                RegistryError::Conflict(action.id.clone())
            } else {
                RegistryError::AlreadyExists(action.id.clone())
            });
        }
        self.publish_manifests_locked(std::slice::from_ref(action), state)
    }

    fn refresh_locked(&self) -> Result<(), RegistryError> {
        let state = scan_directory(&self.actions_dir)?;
        *self.state.write().unwrap_or_else(PoisonError::into_inner) = state;
        Ok(())
    }
}

fn validate_manifest_value(value: &Value) -> Result<(), RegistryError> {
    let errors = SCHEMA_VALIDATOR
        .iter_errors(value)
        .map(|error| error.to_string())
        .collect::<Vec<_>>();
    if !errors.is_empty() {
        return Err(RegistryError::InvalidManifest(errors.join("; ")));
    }
    // JSON Schema cannot compare one property across items.
    let mut labels = HashSet::new();
    let formats = value.pointer("/output/formats").and_then(Value::as_array);
    for label in formats.into_iter().flatten().map(|format| &format["label"]) {
        if !labels.insert(label.as_str()) {
            return Err(RegistryError::InvalidManifest(format!(
                "output.formats: the name {label} is used twice"
            )));
        }
    }
    Ok(())
}

/// Validate on write and import so Studio can still open older files for repair.
fn validate_output_formats(action: &ActionDescriptor) -> Result<(), RegistryError> {
    if let ExecutorConfig::Script {
        script_body: Some(body),
        ..
    } = &action.executor
    {
        // Copies have their own IDs. Edited scripts can support different formats.
        static ARCHIVE: LazyLock<Value> = LazyLock::new(|| {
            serde_json::from_str(include_str!("../../../shared/starter-pack/zip-files.json"))
                .expect("the embedded archive action is JSON")
        });
        static EXTENSIONS: LazyLock<Vec<String>> = LazyLock::new(|| {
            serde_json::from_str(include_str!("../../../shared/archive-extensions.json"))
                .expect("the archive extensions are strings")
        });
        if ARCHIVE["executor"]["scriptBody"].as_str() == Some(body) {
            let output = &action.output;
            let supported = if output.formats.is_empty() {
                output
                    .extension
                    .as_ref()
                    .is_some_and(|ext| EXTENSIONS.contains(ext))
            } else {
                output
                    .formats
                    .iter()
                    .all(|format| EXTENSIONS.contains(&format.extension))
            };
            if output.mode != OutputMode::File || !supported {
                return Err(RegistryError::InvalidManifest(
                    "Archive files needs a file output. Choose ZIP, TAR, TAR.GZ, TAR.XZ or TAR.BZ2.".into()
                ));
            }
        }
    }
    let ExecutorConfig::Process { args, .. } = &action.executor else {
        return Ok(());
    };
    for arg in args.iter().filter(|arg| arg.contains(FORMAT_ARGS)) {
        let problem = if arg != FORMAT_ARGS {
            "must be an argument of its own"
        } else if action.output.formats.is_empty() {
            "needs at least one entry in output.formats"
        } else {
            continue;
        };
        return Err(RegistryError::InvalidManifest(format!(
            "executor.args: {FORMAT_ARGS} {problem}"
        )));
    }
    Ok(())
}

fn scan_directory(directory: &Path) -> Result<RegistryState, RegistryError> {
    let mut state = RegistryState::default();
    let mut paths = Vec::new();
    for entry in fs::read_dir(directory)? {
        let entry = match entry {
            Ok(entry) => entry,
            Err(error) => {
                state.diagnostics.push(error.to_string());
                continue;
            }
        };
        let path = entry.path();
        let is_json = path
            .extension()
            .and_then(|extension| extension.to_str())
            .is_some_and(|extension| extension.eq_ignore_ascii_case("json"));
        if is_json {
            match entry.file_type() {
                Ok(kind) if kind.is_file() => paths.push(path),
                Ok(_) => {}
                Err(error) => state
                    .diagnostics
                    .push(format!("{}: {error}", path.display())),
            }
        }
    }
    paths.sort();

    for path in paths {
        let manifest = match fs::read_to_string(&path) {
            Ok(manifest) => manifest,
            Err(error) => {
                state
                    .diagnostics
                    .push(format!("{}: {error}", path.display()));
                continue;
            }
        };
        let action = match ActionRegistry::parse_manifest(&manifest) {
            Ok(action) => action,
            Err(error) => {
                state
                    .diagnostics
                    .push(format!("{}: {error}", path.display()));
                continue;
            }
        };
        if let Some(original) = state.files.remove(&action.id) {
            state.diagnostics.push(format!(
                "{}: duplicate action id `{}`",
                original.display(),
                action.id
            ));
            state.actions.remove(&action.id);
            state.duplicate_ids.insert(action.id.clone());
        }
        if state.duplicate_ids.contains(&action.id) {
            state.diagnostics.push(format!(
                "{}: duplicate action id `{}`",
                path.display(),
                action.id
            ));
            continue;
        }
        state.files.insert(action.id.clone(), path);
        state.actions.insert(action.id.clone(), action);
    }
    Ok(state)
}

fn create_watcher(
    directory: &Path,
    state: Weak<RwLock<RegistryState>>,
    operation_lock: Weak<Mutex<()>>,
    on_reload: impl Fn() + Send + 'static,
) -> Result<RecommendedWatcher, RegistryError> {
    let directory = directory.to_path_buf();
    // A rename can generate several events. Keep one wake-up for each burst,
    // including events received while a scan is already in progress.
    let (wake, events) = std::sync::mpsc::sync_channel::<Result<(), String>>(1);
    std::thread::Builder::new()
        .name("action-reload".into())
        .spawn(move || {
            while let Ok(event) = events.recv() {
                std::thread::sleep(std::time::Duration::from_millis(40));
                let (Some(state), Some(operation_lock)) =
                    (state.upgrade(), operation_lock.upgrade())
                else {
                    break;
                };
                let guard = operation_lock
                    .lock()
                    .unwrap_or_else(PoisonError::into_inner);
                let error = event
                    .err()
                    .or_else(|| events.try_recv().ok().and_then(Result::err));
                let reload = scan_directory(&directory);
                let mut current_state = state.write().unwrap_or_else(PoisonError::into_inner);
                let updated = match reload {
                    Ok(next_state) => {
                        *current_state = next_state;
                        if let Some(error) = error {
                            append_reload_error(&mut current_state.watcher_errors, error);
                        }
                        true
                    }
                    Err(error) => {
                        append_reload_error(&mut current_state.watcher_errors, error.to_string())
                    }
                };
                drop(current_state);
                drop(guard);
                if updated {
                    on_reload();
                }
            }
        })?;
    RecommendedWatcher::new(
        move |event: notify::Result<notify::Event>| {
            if let Ok(event) = &event {
                if let EventKind::Access(access) = event.kind {
                    if access != AccessKind::Close(AccessMode::Write) {
                        return;
                    }
                }
                if !event.paths.is_empty()
                    && !event.paths.iter().any(|path| {
                        path.extension()
                            .is_some_and(|ext| ext.eq_ignore_ascii_case("json"))
                    })
                {
                    return;
                }
            }
            match event {
                Ok(_) => {
                    let _ = wake.try_send(Ok(()));
                }
                Err(error) => {
                    let _ = wake.send(Err(error.to_string()));
                }
            }
        },
        Config::default(),
    )
    .map_err(|error| RegistryError::Watcher(error.to_string()))
}

fn append_reload_error(errors: &mut Vec<String>, message: String) -> bool {
    if errors.contains(&message) {
        return false;
    }
    const MAX_RELOAD_ERRORS: usize = 256;
    if errors.len() >= MAX_RELOAD_ERRORS {
        errors.remove(0);
    }
    errors.push(message);
    true
}
