use std::collections::{BTreeMap, HashSet};
use std::fs::{self, OpenOptions};
use std::io::{self, Write};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, OnceLock, RwLock, Weak};

use jsonschema::Validator;
use notify::event::{AccessKind, AccessMode};
use notify::{Config, EventKind, RecommendedWatcher, RecursiveMode, Watcher};
use serde::Serialize;
use serde_json::Value;

use crate::descriptor::{ActionDescriptor, DragContext};

mod packs;
pub use packs::{PackCollision, PackPreview};

const ACTION_SCHEMA: &str = include_str!("../../../shared/schemas/action.schema.json");
const STARTER_PACK: &[(&str, &[u8])] = &[
    (
        "ffmpeg-compress.json",
        include_bytes!("../../../shared/starter-pack/ffmpeg-compress.json"),
    ),
    (
        "ffmpeg-extract-audio.json",
        include_bytes!("../../../shared/starter-pack/ffmpeg-extract-audio.json"),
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
const STARTER_MARKER: &str = ".bergamot-starters-seeded";
const STARTER_INITIALIZING_MARKER: &str = ".bergamot-starters-initializing";

static SCHEMA_VALIDATOR: OnceLock<Result<Validator, String>> = OnceLock::new();

#[derive(Debug, thiserror::Error)]
pub enum RegistryError {
    #[error("I/O error: {0}")]
    Io(#[from] io::Error),
    #[error("invalid JSON manifest: {0}")]
    Json(#[from] serde_json::Error),
    #[error("manifest schema is invalid: {0}")]
    InvalidSchema(String),
    #[error("manifest failed schema validation: {0}")]
    InvalidManifest(String),
    #[error("action `{0}` was not found")]
    NotFound(String),
    #[error("action `{0}` already exists")]
    AlreadyExists(String),
    #[error("Action `{0}` changed on disk. Reload it before saving.")]
    Conflict(String),
    #[error(
        "Actions changed since preview. Review the refreshed conflicts before importing again."
    )]
    StalePreview,
    #[error("multiple manifests use action id `{0}")]
    DuplicateId(String),
    #[error("file watcher failed: {0}")]
    Watcher(String),
    #[error("registry lock was poisoned")]
    LockPoisoned,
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

enum SaveMode<'a> {
    Create,
    Upsert,
    Compare(&'a ActionDescriptor),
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
        let actions_dir = path.as_ref().to_path_buf();
        fs::create_dir_all(&actions_dir)?;
        let actions_dir = fs::canonicalize(actions_dir)?;
        initialize_starters(&actions_dir)?;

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
            let _guard = registry
                .operation_lock
                .lock()
                .map_err(|_| RegistryError::LockPoisoned)?;
            registry.refresh_locked()?;
        }
        Ok(registry)
    }

    pub fn parse_manifest(manifest: &str) -> Result<ActionDescriptor, RegistryError> {
        let value: Value = serde_json::from_str(manifest)?;
        validate_manifest_value(&value)?;
        Ok(serde_json::from_value(value)?)
    }

    pub fn get_action(&self, id: &str) -> Option<ActionDescriptor> {
        self.state
            .read()
            .ok()
            .and_then(|state| state.actions.get(id).cloned())
    }

    pub fn list_actions(&self) -> Vec<ActionDescriptor> {
        self.state
            .read()
            .map(|state| state.actions.values().cloned().collect())
            .unwrap_or_default()
    }

    /// Returns every action in wheel order, plus the current manifest problems.
    pub fn snapshot(&self) -> Result<ActionSnapshot, RegistryError> {
        let state = self.state.read().map_err(|_| RegistryError::LockPoisoned)?;
        let mut actions: Vec<_> = state.actions.values().cloned().collect();
        actions.sort_by(crate::matcher::wheel_order);
        Ok(ActionSnapshot {
            actions,
            diagnostics: state
                .diagnostics
                .iter()
                .chain(&state.watcher_errors)
                .cloned()
                .collect(),
        })
    }

    pub fn available_actions(&self, context: &DragContext) -> Vec<ActionDescriptor> {
        crate::matcher::available_actions(&self.list_actions(), context)
    }

    pub fn save_action(&self, action: &ActionDescriptor) -> Result<(), RegistryError> {
        let _guard = self
            .operation_lock
            .lock()
            .map_err(|_| RegistryError::LockPoisoned)?;
        self.save_action_locked(action, SaveMode::Upsert)
    }

    /// Replaces a saved action only if its current contents match the editor's snapshot.
    pub fn save_action_if_unchanged(
        &self,
        action: &ActionDescriptor,
        expected: &ActionDescriptor,
    ) -> Result<(), RegistryError> {
        let _guard = self
            .operation_lock
            .lock()
            .map_err(|_| RegistryError::LockPoisoned)?;
        self.save_action_locked(action, SaveMode::Compare(expected))
    }

    pub fn delete_action(&self, id: &str) -> Result<(), RegistryError> {
        let _guard = self
            .operation_lock
            .lock()
            .map_err(|_| RegistryError::LockPoisoned)?;
        self.refresh_locked()?;
        let state = self.state.read().map_err(|_| RegistryError::LockPoisoned)?;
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
        if Self::parse_manifest(&current)?.id != id {
            self.refresh_locked()?;
            return Err(RegistryError::NotFound(id.to_owned()));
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
        let _guard = self
            .operation_lock
            .lock()
            .map_err(|_| RegistryError::LockPoisoned)?;
        self.refresh_locked()?;
        let state = self.state.read().map_err(|_| RegistryError::LockPoisoned)?;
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
        self.save_action_locked(&action, SaveMode::Create)?;
        Ok(action)
    }

    pub fn import_action(&self, manifest: &str) -> Result<ActionDescriptor, RegistryError> {
        let action = Self::parse_manifest(manifest)?;
        let _guard = self
            .operation_lock
            .lock()
            .map_err(|_| RegistryError::LockPoisoned)?;
        self.save_action_locked(&action, SaveMode::Create)?;
        Ok(action)
    }

    pub fn export_action(&self, id: &str) -> Result<String, RegistryError> {
        let state = self.state.read().map_err(|_| RegistryError::LockPoisoned)?;
        if state.duplicate_ids.contains(id) {
            return Err(RegistryError::DuplicateId(id.to_owned()));
        }
        let action = state
            .actions
            .get(id)
            .cloned()
            .ok_or_else(|| RegistryError::NotFound(id.to_owned()))?;
        drop(state);
        Ok(serde_json::to_string_pretty(&action)?)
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
        let _guard = self
            .operation_lock
            .lock()
            .map_err(|_| RegistryError::LockPoisoned)?;
        self.refresh_locked()?;

        let state = self.state.read().map_err(|_| RegistryError::LockPoisoned)?;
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

    pub fn take_reload_errors(&self) -> Vec<String> {
        self.state
            .write()
            .map(|mut state| {
                let mut errors = std::mem::take(&mut state.diagnostics);
                errors.append(&mut state.watcher_errors);
                errors
            })
            .unwrap_or_else(|_| vec![RegistryError::LockPoisoned.to_string()])
    }

    fn save_action_locked(
        &self,
        action: &ActionDescriptor,
        mode: SaveMode<'_>,
    ) -> Result<(), RegistryError> {
        let value = serde_json::to_value(action)?;
        validate_manifest_value(&value)?;

        self.refresh_locked()?;
        let state = self.state.read().map_err(|_| RegistryError::LockPoisoned)?;
        if state.duplicate_ids.contains(&action.id) {
            return Err(RegistryError::DuplicateId(action.id.clone()));
        }
        let existing_path = state.files.get(&action.id).cloned();
        let expected = match mode {
            SaveMode::Create if existing_path.is_some() => {
                return Err(RegistryError::AlreadyExists(action.id.clone()));
            }
            SaveMode::Compare(expected) => {
                if state.actions.get(&action.id) != Some(expected) {
                    return Err(RegistryError::Conflict(action.id.clone()));
                }
                Some(expected)
            }
            _ => None,
        };
        drop(state);
        self.write_action_file(action, existing_path.as_deref(), expected)?;
        self.refresh_locked()?;
        Ok(())
    }

    fn write_action_file(
        &self,
        action: &ActionDescriptor,
        existing_path: Option<&Path>,
        expected: Option<&ActionDescriptor>,
    ) -> Result<(), RegistryError> {
        let value = serde_json::to_value(action)?;
        validate_manifest_value(&value)?;

        let mut contents = serde_json::to_vec_pretty(action)?;
        contents.push(b'\n');
        if let Some(target) = existing_path {
            let staged = crate::stage_temp_file(&self.actions_dir, &contents)?;
            let current = fs::read_to_string(target)
                .map_err(RegistryError::from)
                .and_then(|manifest| Self::parse_manifest(&manifest));
            if expected.is_some_and(|expected| current.as_ref().ok() != Some(expected)) {
                self.refresh_locked()?;
                return Err(RegistryError::Conflict(action.id.clone()));
            }
            if current?.id != action.id {
                self.refresh_locked()?;
                return Err(RegistryError::NotFound(action.id.clone()));
            }
            staged.persist(target).map_err(|error| error.error)?;
        } else {
            let target = self.actions_dir.join(format!("action-{}.json", action.id));
            crate::write_atomic(&target, &contents, false).map_err(|error| {
                if error.kind() == io::ErrorKind::AlreadyExists {
                    RegistryError::AlreadyExists(action.id.clone())
                } else {
                    RegistryError::Io(error)
                }
            })?;
        }
        Ok(())
    }

    fn refresh_locked(&self) -> Result<(), RegistryError> {
        let state = scan_directory(&self.actions_dir)?;
        *self
            .state
            .write()
            .map_err(|_| RegistryError::LockPoisoned)? = state;
        Ok(())
    }
}

fn validate_manifest_value(value: &Value) -> Result<(), RegistryError> {
    let validator = schema_validator()?;
    let errors = validator
        .iter_errors(value)
        .map(|error| error.to_string())
        .collect::<Vec<_>>();
    if errors.is_empty() {
        Ok(())
    } else {
        Err(RegistryError::InvalidManifest(errors.join("; ")))
    }
}

fn schema_validator() -> Result<&'static Validator, RegistryError> {
    let result = SCHEMA_VALIDATOR.get_or_init(|| {
        let schema: Value =
            serde_json::from_str(ACTION_SCHEMA).map_err(|error| error.to_string())?;
        jsonschema::options()
            .should_validate_formats(true)
            .build(&schema)
            .map_err(|error| error.to_string())
    });
    result
        .as_ref()
        .map_err(|error| RegistryError::InvalidSchema(error.clone()))
}

fn initialize_starters(actions_dir: &Path) -> Result<(), RegistryError> {
    let marker_path = actions_dir.join(STARTER_MARKER);
    if !marker_path.exists() {
        let initializing_path = actions_dir.join(STARTER_INITIALIZING_MARKER);
        let directory_is_empty = fs::read_dir(actions_dir)?.next().transpose()?.is_none();
        let should_seed = initializing_path.exists() || directory_is_empty;
        if should_seed {
            match OpenOptions::new()
                .write(true)
                .create_new(true)
                .open(&initializing_path)
            {
                Ok(_) => {}
                Err(error) if error.kind() == io::ErrorKind::AlreadyExists => {}
                Err(error) => return Err(error.into()),
            }
            for (filename, contents) in STARTER_PACK {
                let path = actions_dir.join(filename);
                if !path.exists() {
                    write_starter_atomically(actions_dir, &path, contents)?;
                }
            }
            if !marker_path.exists() {
                match fs::rename(&initializing_path, &marker_path) {
                    Ok(()) => {}
                    Err(_error) if marker_path.exists() => {}
                    Err(error) => return Err(error.into()),
                }
            }
        } else {
            match OpenOptions::new()
                .write(true)
                .create_new(true)
                .open(marker_path)
            {
                Ok(mut marker) => marker.write_all(b"1\n")?,
                Err(error) if error.kind() == io::ErrorKind::AlreadyExists => {}
                Err(error) => return Err(error.into()),
            }
        }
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
                let Ok(guard) = operation_lock.lock() else {
                    break;
                };
                let error = event
                    .err()
                    .or_else(|| events.try_recv().ok().and_then(Result::err));
                let reload = scan_directory(&directory);
                let updated = state.write().is_ok_and(|mut current_state| match reload {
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
                });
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

fn write_starter_atomically(
    _directory: &Path,
    target: &Path,
    contents: &[u8],
) -> Result<(), RegistryError> {
    match crate::write_atomic(target, contents, false) {
        Ok(()) => Ok(()),
        Err(error) if error.kind() == io::ErrorKind::AlreadyExists => Ok(()),
        Err(error) => Err(error.into()),
    }
}
