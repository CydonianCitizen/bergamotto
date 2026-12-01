//! Headless action manifests, matching, and execution for Bergamot.

pub mod descriptor;
pub mod dispatcher;
pub mod executors;
pub mod managed_tools;
pub mod matcher;
pub mod registry;
pub mod secrets;
pub mod settings;
pub mod staging;

pub use descriptor::{
    ActionDescriptor, ActionInvocation, ActionProgress, ActionResult, Cardinality, DragContext,
    ExecutorConfig, MatchingRule, OutputConfig, OutputMode, Platform,
};
pub use dispatcher::Dispatcher;
pub use executors::ExecutionError;
pub use matcher::available_actions;
pub use registry::{ActionRegistry, PackCollision, PackPreview, RegistryError};
pub use secrets::{KeyringSecretStore, MemorySecretStore, SecretError, SecretStore};
pub use settings::{AppSettings, ModifierKey, SettingsStore};
pub use tokio_util::sync::CancellationToken;

pub fn stage_temp_file(
    directory: &std::path::Path,
    contents: &[u8],
) -> std::io::Result<tempfile::NamedTempFile> {
    let mut file = tempfile::NamedTempFile::new_in(directory)?;
    std::io::Write::write_all(&mut file, contents)?;
    file.as_file().sync_all()?;
    Ok(file)
}

pub fn write_atomic(path: &std::path::Path, contents: &[u8], clobber: bool) -> std::io::Result<()> {
    let directory = path
        .parent()
        .filter(|parent| !parent.as_os_str().is_empty())
        .unwrap_or_else(|| std::path::Path::new("."));
    let temp = stage_temp_file(directory, contents)?;
    if clobber {
        temp.persist(path).map_err(|error| error.error)?;
    } else {
        temp.persist_noclobber(path).map_err(|error| error.error)?;
    }
    Ok(())
}
