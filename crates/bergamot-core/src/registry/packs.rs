use crate::ExecutorConfig;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use tempfile::NamedTempFile;

use super::*;

#[derive(Clone, Copy, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum PackCollision {
    Reject,
    Overwrite,
    Duplicate,
}

#[derive(Debug, Serialize)]
pub struct PackPreview {
    pub count: usize,
    pub collisions: Vec<String>,
    pub revision: String,
}

// Include the incoming pack and only the local manifests it could replace.
fn pack_revision(
    actions: &[ActionDescriptor],
    state: &RegistryState,
) -> Result<String, RegistryError> {
    let mut hash = Sha256::new();
    for action in actions {
        hash.update(serde_json::to_vec(&(
            action,
            state.actions.get(&action.id),
            state.duplicate_ids.contains(&action.id),
        ))?);
    }
    Ok(format!("{:x}", hash.finalize()))
}

impl ActionRegistry {
    /// Exports a single saved action, or all enabled actions, as a JSON array.
    pub fn export_pack(&self, id: Option<&str>) -> Result<String, RegistryError> {
        let state = self.state.read().map_err(|_| RegistryError::LockPoisoned)?;
        let actions = match id {
            Some(id) => {
                if state.duplicate_ids.contains(id) {
                    return Err(RegistryError::DuplicateId(id.to_owned()));
                }
                vec![state
                    .actions
                    .get(id)
                    .ok_or_else(|| RegistryError::NotFound(id.to_owned()))?]
            }
            None => state
                .actions
                .values()
                .filter(|action| action.enabled)
                .collect(),
        };
        if actions.is_empty() {
            return Err(RegistryError::InvalidManifest(
                "No enabled actions to export".into(),
            ));
        }
        Ok(serde_json::to_string_pretty(&actions)? + "\n")
    }

    pub fn preview_pack(&self, document: &str) -> Result<PackPreview, RegistryError> {
        let actions = parse_pack(document)?;
        let _guard = self
            .operation_lock
            .lock()
            .map_err(|_| RegistryError::LockPoisoned)?;
        self.refresh_locked()?;
        let state = self.state.read().map_err(|_| RegistryError::LockPoisoned)?;
        let collisions = actions
            .iter()
            .filter(|action| has_id(&state, &action.id))
            .map(|action| action.id.clone())
            .collect();
        Ok(PackPreview {
            count: actions.len(),
            collisions,
            revision: pack_revision(&actions, &state)?,
        })
    }

    /// Validates and stages every manifest before publishing. Rolls back committed files on error.
    pub fn import_pack(
        &self,
        document: &str,
        collision: PackCollision,
    ) -> Result<Vec<ActionDescriptor>, RegistryError> {
        self.import_pack_locked(document, collision, None)
    }

    pub fn import_previewed_pack(
        &self,
        document: &str,
        collision: PackCollision,
        revision: &str,
    ) -> Result<Vec<ActionDescriptor>, RegistryError> {
        self.import_pack_locked(document, collision, Some(revision))
    }

    fn import_pack_locked(
        &self,
        document: &str,
        collision: PackCollision,
        revision: Option<&str>,
    ) -> Result<Vec<ActionDescriptor>, RegistryError> {
        let mut actions = parse_pack(document)?;
        let _guard = self
            .operation_lock
            .lock()
            .map_err(|_| RegistryError::LockPoisoned)?;
        self.refresh_locked()?;
        let state = self.state.read().map_err(|_| RegistryError::LockPoisoned)?;
        if let Some(expected) = revision {
            if pack_revision(&actions, &state)? != expected {
                return Err(RegistryError::StalePreview);
            }
        }
        let mut reserved: HashSet<String> =
            actions.iter().map(|action| action.id.clone()).collect();
        let mut renamed = BTreeMap::new();
        for action in &mut actions {
            if has_id(&state, &action.id) {
                match collision {
                    PackCollision::Reject => {
                        return Err(RegistryError::AlreadyExists(action.id.clone()))
                    }
                    PackCollision::Overwrite if state.duplicate_ids.contains(&action.id) => {
                        return Err(RegistryError::DuplicateId(action.id.clone()))
                    }
                    PackCollision::Overwrite => {}
                    PackCollision::Duplicate => loop {
                        let id = ActionRegistry::next_duplicate_id(&action.id);
                        if !has_id(&state, &id) && reserved.insert(id.clone()) {
                            renamed.insert(action.id.clone(), id.clone());
                            action.id = id;
                            break;
                        }
                    },
                }
            }
        }
        for action in &mut actions {
            if let ExecutorConfig::Pipeline { steps, .. } = &mut action.executor {
                for step in steps {
                    if let Some(new_id) = renamed.get(step) {
                        step.clone_from(new_id);
                    }
                }
            }
        }
        self.publish_manifests_locked(&actions, state)?;
        Ok(actions)
    }

    pub(super) fn publish_manifests_locked(
        &self,
        actions: &[ActionDescriptor],
        state: std::sync::RwLockReadGuard<'_, RegistryState>,
    ) -> Result<(), RegistryError> {
        let mut staged = Vec::with_capacity(actions.len());
        for action in actions {
            staged.push(PendingManifest::new(&self.actions_dir, &state, action)?);
        }
        drop(state);

        let mut committed = Vec::with_capacity(staged.len());
        let result = (|| {
            for pending in staged {
                committed.push(pending.publish()?);
            }
            self.refresh_locked()
        })();
        if let Err(original) = result {
            let rollback_errors = committed
                .into_iter()
                .rev()
                .filter_map(|manifest| manifest.restore().err().map(|error| error.to_string()))
                .collect::<Vec<_>>();
            self.refresh_locked()?;
            if !rollback_errors.is_empty() {
                return Err(RegistryError::PackRollback {
                    original: original.to_string(),
                    rollback: rollback_errors.join(", "),
                });
            }
            return Err(original);
        }
        Ok(())
    }
}

fn parse_pack(document: &str) -> Result<Vec<ActionDescriptor>, RegistryError> {
    let values = match serde_json::from_str(document)? {
        Value::Array(values) => values,
        value => vec![value],
    };
    if values.is_empty() {
        return Err(RegistryError::InvalidManifest(
            "Action pack is empty".into(),
        ));
    }
    let mut seen = HashSet::new();
    let mut actions = Vec::with_capacity(values.len());
    for (index, value) in values.into_iter().enumerate() {
        validate_manifest_value(&value).map_err(|error| {
            RegistryError::InvalidManifest(format!("Action {}: {error}", index + 1))
        })?;
        let action: ActionDescriptor = serde_json::from_value(value)?;
        if !seen.insert(action.id.clone()) {
            return Err(RegistryError::DuplicateId(action.id));
        }
        actions.push(action);
    }
    Ok(actions)
}

fn has_id(state: &RegistryState, id: &str) -> bool {
    state.files.contains_key(id) || state.duplicate_ids.contains(id)
}

struct PendingManifest {
    target: PathBuf,
    original: Option<NamedTempFile>,
    replacement: NamedTempFile,
    replacement_contents: Vec<u8>,
}

impl PendingManifest {
    fn new(
        directory: &Path,
        state: &RegistryState,
        action: &ActionDescriptor,
    ) -> Result<Self, RegistryError> {
        let existing = state.files.get(&action.id);
        let target = existing
            .cloned()
            .unwrap_or_else(|| directory.join(format!("action-{}.json", action.id)));
        let original = if existing.is_some() {
            let current = fs::read_to_string(&target)?;
            if state.actions.get(&action.id) != Some(&ActionRegistry::parse_manifest(&current)?) {
                return Err(RegistryError::Conflict(action.id.clone()));
            }
            Some(crate::stage_temp_file(directory, current.as_bytes())?)
        } else {
            match target.symlink_metadata() {
                Ok(_) => return Err(RegistryError::AlreadyExists(action.id.clone())),
                Err(error) if error.kind() == io::ErrorKind::NotFound => {}
                Err(error) => return Err(error.into()),
            }
            None
        };
        let mut replacement_contents = serde_json::to_vec_pretty(action)?;
        replacement_contents.push(b'\n');
        let replacement = crate::stage_temp_file(directory, &replacement_contents)?;
        Ok(Self {
            target,
            original,
            replacement,
            replacement_contents,
        })
    }

    fn publish(self) -> Result<CommittedManifest, RegistryError> {
        if let Some(original) = &self.original {
            if fs::read(&self.target)? != fs::read(original.path())? {
                return Err(io::Error::other(format!(
                    "{} changed during import",
                    self.target.display()
                ))
                .into());
            }
            self.replacement
                .persist(&self.target)
                .map_err(|error| error.error)?;
        } else {
            self.replacement
                .persist_noclobber(&self.target)
                .map_err(|error| error.error)?;
        }
        Ok(CommittedManifest {
            target: self.target,
            original: self.original,
            replacement_contents: self.replacement_contents,
        })
    }
}

struct CommittedManifest {
    target: PathBuf,
    original: Option<NamedTempFile>,
    replacement_contents: Vec<u8>,
}

impl CommittedManifest {
    fn restore(self) -> io::Result<()> {
        if fs::read(&self.target)? != self.replacement_contents {
            return Err(io::Error::other(format!(
                "{} changed during import",
                self.target.display()
            )));
        }
        if let Some(original) = self.original {
            original
                .persist(&self.target)
                .map_err(|error| error.error)?;
        } else {
            fs::remove_file(self.target)?;
        }
        Ok(())
    }
}
