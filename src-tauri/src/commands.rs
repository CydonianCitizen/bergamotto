use std::collections::{BTreeMap, HashMap, HashSet};
use std::path::PathBuf;
use std::sync::{Arc, Mutex, PoisonError};

use bergamot_core::descriptor::Platform;
use bergamot_core::executors::process::ToolSource;
use bergamot_core::managed_tools::installer::{install_tool_with_stages, InstallStage};
use bergamot_core::managed_tools::manifest::{ManagedToolsManifest, ToolDefinition};
use bergamot_core::registry::ActionSnapshot;
use bergamot_core::{
    ActionDescriptor, ActionInvocation, ActionRegistry, AppSettings, CancellationToken, Dispatcher,
    DragContext, ExecutorConfig, KeyringSecretStore, ModifierKey, SecretError, SecretStore,
    SettingsStore,
};
use serde::Serialize;
use tauri::ipc::Channel;
use tauri::{AppHandle, Emitter, Manager, PhysicalPosition, Position, State};
use tauri_plugin_global_shortcut::GlobalShortcutExt;
use tauri_plugin_opener::OpenerExt;

use crate::{jobs, windows};

#[derive(Default)]
pub struct DownloadRegistry(Mutex<HashMap<String, ToolOperation>>);

enum ToolOperation {
    Install {
        request_id: String,
        token: CancellationToken,
    },
    Uninstall,
}

struct ToolOperationGuard<'a> {
    registry: &'a DownloadRegistry,
    tool: &'a str,
    token: Option<CancellationToken>,
}

impl DownloadRegistry {
    fn begin<'a>(
        &'a self,
        tool: &'a str,
        request_id: Option<&str>,
    ) -> Result<ToolOperationGuard<'a>, String> {
        let mut operations = self.0.lock().map_err(|_| "Lock poisoned")?;
        let std::collections::hash_map::Entry::Vacant(slot) = operations.entry(tool.to_owned())
        else {
            return Err(format!(
                "An install or removal for '{tool}' is already in progress"
            ));
        };
        let token = if let Some(request_id) = request_id {
            let token = CancellationToken::new();
            slot.insert(ToolOperation::Install {
                request_id: request_id.to_owned(),
                token: token.clone(),
            });
            Some(token)
        } else {
            slot.insert(ToolOperation::Uninstall);
            None
        };
        Ok(ToolOperationGuard {
            registry: self,
            tool,
            token,
        })
    }

    fn cancel(&self, tool: &str, request_id: &str) -> Result<(), String> {
        let operations = self.0.lock().map_err(|_| "Lock poisoned")?;
        if let Some(ToolOperation::Install { token, .. }) = operations.get(tool).filter(
            |operation| matches!(operation, ToolOperation::Install { request_id: active, .. } if active == request_id),
        ) {
            token.cancel();
        }
        Ok(())
    }
}

impl Drop for ToolOperationGuard<'_> {
    fn drop(&mut self) {
        self.registry
            .0
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .remove(self.tool);
    }
}

pub struct Actions {
    pub directory: PathBuf,
    pub registry: Arc<ActionRegistry>,
    pub dispatcher: Arc<Dispatcher>,
}

async fn access_secret<T: Send + 'static>(
    operation: impl FnOnce(KeyringSecretStore) -> Result<T, SecretError> + Send + 'static,
) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(move || operation(KeyringSecretStore))
        .await
        .map_err(|_| "Credential store operation failed".to_owned())?
        .map_err(|error| error.to_string())
}

#[tauri::command]
pub async fn set_secret(key: String, value: String) -> Result<(), String> {
    access_secret(move |store| store.set_secret(&key, &value)).await
}

#[tauri::command]
pub async fn has_secret(key: String) -> Result<bool, String> {
    access_secret(move |store| store.has_secret(&key)).await
}

#[tauri::command]
pub async fn delete_secret(key: String) -> Result<(), String> {
    access_secret(move |store| store.delete_secret(&key)).await
}

#[tauri::command]
pub fn get_settings(settings: State<'_, Arc<SettingsStore>>) -> AppSettings {
    settings.snapshot()
}

#[tauri::command]
pub async fn save_settings(
    app: AppHandle,
    modifier_key: ModifierKey,
    global_shortcut: Option<String>,
    custom_paths: Vec<String>,
    tool_overrides: HashMap<String, String>,
    launch_at_startup: Option<bool>,
    launch_silently: Option<bool>,
) -> Result<(), String> {
    let handle = app.clone();
    let (send, receive) = tokio::sync::oneshot::channel();
    app.run_on_main_thread(move || {
        let result = (|| {
            let store = handle.state::<Arc<SettingsStore>>();
            let previous = store.snapshot();
            let old = crate::parse_shortcut(&previous.global_shortcut).ok().flatten();
            let requested = global_shortcut
                .as_deref()
                .map(crate::parse_shortcut)
                .transpose()?;
            let shortcuts = handle.global_shortcut();
            let staged = requested.flatten().filter(|key| !shortcuts.is_registered(*key));
            if let Some(key) = staged {
                crate::register_shortcut(&handle, key)?;
            }
            let next_launch_at_startup = launch_at_startup.unwrap_or(previous.launch_at_startup);
            let next_launch_silently = launch_silently.unwrap_or(previous.launch_silently);
            let result = crate::global_drag::update_settings(&handle, |settings| {
                settings.modifier_key = modifier_key;
                if let Some(shortcut) = global_shortcut {
                    settings.global_shortcut = shortcut;
                }
                settings.custom_paths = custom_paths;
                settings.tool_overrides = tool_overrides;
                settings.launch_at_startup = next_launch_at_startup;
                settings.launch_silently = next_launch_silently;
            })
            .and_then(|()| {
                if launch_at_startup.is_some() || launch_silently.is_some() {
                    if let Err(error) = os_adapter::autostart::set_enabled(
                        next_launch_at_startup,
                        next_launch_silently,
                    ) {
                        crate::global_drag::update_settings(&handle, |settings| {
                            *settings = previous;
                        })
                        .map_err(|rollback| format!(
                            "Could not update startup configuration: {error}. Could not restore settings: {rollback}"
                        ))?;
                        return Err(format!("Could not update startup configuration: {error}"));
                    }
                }
                Ok(())
            });
            let active = crate::parse_shortcut(&store.snapshot().global_shortcut).ok().flatten();
            for key in [staged, old].into_iter().flatten() {
                if Some(key) != active && shortcuts.is_registered(key)
                {
                    if let Err(error) = shortcuts.unregister(key) {
                        eprintln!("Could not unregister shortcut '{key}': {error}");
                    }
                }
            }
            result
        })();
        let _ = send.send(result);
    })
    .map_err(|error| error.to_string())?;
    receive
        .await
        .map_err(|_| "Could not save settings".to_owned())?
}

#[tauri::command]
pub fn test_global_shortcut(app: AppHandle, shortcut: String) -> Result<(), String> {
    let Some(key) = crate::parse_shortcut(&shortcut)? else {
        return Ok(());
    };
    let shortcuts = app.global_shortcut();
    if shortcuts.is_registered(key) {
        return Ok(());
    }
    crate::register_shortcut(&app, key)?;
    shortcuts
        .unregister(key)
        .map_err(|error| format!("Could not release the test shortcut '{key}': {error}"))
}

#[derive(Clone, Copy, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FileManagerMenuStatus {
    pub supported: bool,
    pub installed: bool,
}

#[tauri::command]
pub fn get_file_manager_menu_status() -> FileManagerMenuStatus {
    FileManagerMenuStatus {
        supported: os_adapter::context_menu::is_supported(),
        installed: os_adapter::context_menu::is_installed(),
    }
}

#[tauri::command]
pub fn set_file_manager_menu_enabled(enabled: bool) -> Result<FileManagerMenuStatus, String> {
    os_adapter::context_menu::set_installed(enabled)
        .map_err(|error| format!("Could not update Dolphin context menu: {error}"))?;
    Ok(get_file_manager_menu_status())
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ToolStatus {
    pub tool: String,
    pub path: Option<PathBuf>,
    pub message: Option<String>,
    pub source: ToolSource,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ManagedToolInfo {
    pub id: String,
    pub name: String,
    pub description: String,
    pub status: ToolSource,
    pub version: Option<String>,
    pub installed_path: Option<String>,
    pub license_name: String,
    pub license_url: String,
    pub is_copyleft: bool,
    pub source_url: String,
    pub estimated_size_bytes: u64,
    pub installed_size_bytes: Option<u64>,
    pub supported_on_current_platform: bool,
    pub manual_instructions: Option<String>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ToolDownloadProgress {
    pub tool: String,
    pub downloaded_bytes: u64,
    pub total_bytes: Option<u64>,
    pub stage: InstallStage,
}

type DependencyResult = (Option<PathBuf>, ToolSource, Option<String>);

fn dependency_actions<'a>(
    actions: &'a [ActionDescriptor],
    root: Option<&str>,
) -> Vec<&'a ActionDescriptor> {
    let Some(root) = root else {
        return actions.iter().collect();
    };
    let by_id: HashMap<_, _> = actions
        .iter()
        .map(|action| (action.id.as_str(), action))
        .collect();
    let mut pending = vec![root];
    let mut visited = HashSet::new();
    let mut result = Vec::new();
    while let Some(id) = pending.pop() {
        if !visited.insert(id) {
            continue;
        }
        let Some(action) = by_id.get(id).copied().filter(|action| action.enabled) else {
            continue;
        };
        if let ExecutorConfig::Pipeline { steps, .. } = &action.executor {
            pending.extend(steps.iter().rev().map(String::as_str));
        } else {
            result.push(action);
        }
    }
    result
}

#[tauri::command]
pub async fn check_action_dependencies(
    action_id: Option<String>,
    actions: State<'_, Actions>,
    settings: State<'_, Arc<SettingsStore>>,
) -> Result<BTreeMap<String, ToolStatus>, String> {
    let actions = actions.registry.list_actions();
    let settings = settings.snapshot();
    let mut statuses = BTreeMap::new();
    let mut cache: HashMap<(String, Option<String>), DependencyResult> = HashMap::new();
    let cancel = CancellationToken::new();

    for action in dependency_actions(&actions, action_id.as_deref()) {
        let (tool, manifest_path) = match &action.executor {
            ExecutorConfig::Process { program, env, .. } => {
                let path = env.iter().find_map(|(name, value)| {
                    (name == "PATH" || (cfg!(windows) && name.eq_ignore_ascii_case("PATH")))
                        .then_some(value.clone())
                });
                (program.clone(), path)
            }
            ExecutorConfig::Script { interpreter, .. } => (interpreter.clone(), None),
            ExecutorConfig::Webhook { .. } | ExecutorConfig::Pipeline { .. } => continue,
        };
        let key = (tool.clone(), manifest_path);
        let (path, source, message) = if let Some(cached) = cache.get(&key) {
            cached.clone()
        } else {
            let resolved = match bergamot_core::executors::process::resolve_dependency_detailed(
                &action.executor,
                &settings,
                &cancel,
            )
            .await
            {
                Ok(Some(dep)) => (Some(dep.path), dep.source, None),
                Ok(None) => (None, ToolSource::System, None),
                Err(error) => (None, ToolSource::Missing, Some(error.to_string())),
            };
            cache.insert(key, resolved.clone());
            resolved
        };
        let tool = if source == ToolSource::Missing {
            bergamot_core::managed_tools::canonical_tool_id(&tool).to_owned()
        } else {
            tool
        };
        statuses.insert(
            action.id.clone(),
            ToolStatus {
                tool,
                path,
                message,
                source,
            },
        );
    }
    Ok(statuses)
}

fn dir_size(path: &std::path::Path) -> u64 {
    let mut total = 0;
    if let Ok(entries) = std::fs::read_dir(path) {
        for entry in entries.flatten() {
            if let Ok(meta) = entry.metadata() {
                if meta.is_dir() {
                    total += dir_size(&entry.path());
                } else {
                    total += meta.len();
                }
            }
        }
    }
    total
}

async fn build_managed_tool_info(
    manifest: &ManagedToolsManifest,
    settings: &AppSettings,
    tool_id: &str,
    tool_def: &ToolDefinition,
) -> ManagedToolInfo {
    let platform_key = ManagedToolsManifest::current_platform_key();
    let tools_dir = settings.managed_tools_dir();
    let asset = platform_key.and_then(|pk| tool_def.platforms.get(pk));
    let supported = asset.is_some();
    let manual_instructions = manifest.get_manual_instruction(tool_id).map(str::to_owned);

    let mut status = ToolSource::Missing;
    let mut installed_path: Option<String> = None;
    let version = asset.map(|asset| asset.version.clone());
    let mut installed_size_bytes: Option<u64> = None;

    if let (Some(tools_dir), Some(asset)) = (tools_dir, asset) {
        let target_dir = tools_dir.join(tool_id).join(&asset.version);
        let target_bin = target_dir.join(&asset.binary_path);
        if let Some((bin_path, size)) = tauri::async_runtime::spawn_blocking(move || {
            target_bin.exists().then(|| {
                (
                    target_bin.to_string_lossy().into_owned(),
                    dir_size(&target_dir),
                )
            })
        })
        .await
        .ok()
        .flatten()
        {
            status = ToolSource::Managed;
            installed_path = Some(bin_path);
            installed_size_bytes = Some(size);
        }
    }

    if status == ToolSource::Missing {
        let executor = ExecutorConfig::Process {
            program: tool_id.to_owned(),
            args: vec![],
            working_directory: None,
            env: BTreeMap::new(),
            timeout_seconds: 30,
        };
        let cancel = CancellationToken::new();
        if let Ok(Some(dep)) = bergamot_core::executors::process::resolve_dependency_detailed(
            &executor, settings, &cancel,
        )
        .await
        {
            // An older managed version can still be in use here.
            status = dep.source;
            installed_path = Some(dep.path.to_string_lossy().into_owned());
        }
    }

    ManagedToolInfo {
        id: tool_id.to_owned(),
        name: tool_def.name.clone(),
        description: tool_def.description.clone(),
        status,
        version,
        installed_path,
        license_name: tool_def.license.name.clone(),
        license_url: tool_def.license.url.clone(),
        is_copyleft: tool_def.license.is_copyleft,
        source_url: tool_def.license.source_url.clone(),
        estimated_size_bytes: asset.map(|a| a.size_bytes).unwrap_or(0),
        installed_size_bytes,
        supported_on_current_platform: supported,
        manual_instructions,
    }
}

#[tauri::command]
pub async fn get_managed_tools_status(
    tool: Option<String>,
    settings: State<'_, Arc<SettingsStore>>,
) -> Result<Vec<ManagedToolInfo>, String> {
    let settings = settings.snapshot();
    let manifest = ManagedToolsManifest::load_embedded()
        .map_err(|e| format!("Could not load managed tools manifest: {e}"))?;

    let mut result = Vec::with_capacity(manifest.tools.len());
    for (tool_id, tool_def) in &manifest.tools {
        if tool.as_ref().is_some_and(|id| id != tool_id) {
            continue;
        }
        result.push(build_managed_tool_info(manifest, &settings, tool_id, tool_def).await);
    }

    Ok(result)
}

#[tauri::command]
pub async fn install_managed_tool(
    app: AppHandle,
    settings: State<'_, Arc<SettingsStore>>,
    registry: State<'_, DownloadRegistry>,
    tool: String,
    request_id: String,
    progress: Channel<ToolDownloadProgress>,
) -> Result<ManagedToolInfo, String> {
    let manifest = ManagedToolsManifest::load_embedded()
        .map_err(|e| format!("Could not load manifest: {e}"))?;
    let tool_def = manifest
        .tools
        .get(&tool)
        .ok_or_else(|| format!("Tool '{tool}' is not defined in manifest"))?;

    let snapshot = settings.snapshot();
    let tools_dir = snapshot
        .managed_tools_dir()
        .ok_or_else(|| "Could not determine local tools directory".to_string())?;

    let operation = registry.begin(&tool, Some(&request_id))?;
    let cancel = operation
        .token
        .as_ref()
        .expect("install has a cancellation token");
    let on_stage = |stage| {
        let _ = progress.send(ToolDownloadProgress {
            tool: tool.clone(),
            downloaded_bytes: 0,
            total_bytes: None,
            stage,
        });
    };
    let download_progress = progress.clone();
    let tool_name_for_event = tool.clone();
    let on_progress = move |downloaded: u64, total: Option<u64>| {
        let _ = download_progress.send(ToolDownloadProgress {
            tool: tool_name_for_event.clone(),
            downloaded_bytes: downloaded,
            total_bytes: total,
            stage: InstallStage::Downloading,
        });
    };
    // Let the owning dialog cancel even before the download receives response headers.
    install_tool_with_stages(manifest, &tool, &tools_dir, on_progress, on_stage, cancel)
        .await
        .map_err(|error| error.to_string())?;
    let _ = app.emit("actions:updated", ());
    Ok(build_managed_tool_info(manifest, &snapshot, &tool, tool_def).await)
}

#[tauri::command]
pub async fn uninstall_managed_tool(
    app: AppHandle,
    settings: State<'_, Arc<SettingsStore>>,
    registry: State<'_, DownloadRegistry>,
    tool: String,
) -> Result<ManagedToolInfo, String> {
    let manifest = ManagedToolsManifest::load_embedded()
        .map_err(|e| format!("Could not load managed tools manifest: {e}"))?;
    validate_managed_tool_id(manifest, &tool)?;

    let snapshot = settings.snapshot();
    let tools_dir = snapshot
        .managed_tools_dir()
        .ok_or_else(|| "Could not determine local tools directory".to_string())?;

    let _operation = registry.begin(&tool, None)?;
    bergamot_core::managed_tools::uninstall_tool(&tools_dir, &tool)
        .map_err(|e| format!("Failed to uninstall tool: {e}"))?;

    let _ = app.emit("actions:updated", ());
    let tool_def = manifest
        .tools
        .get(&tool)
        .ok_or_else(|| "Tool status not found".to_string())?;
    Ok(build_managed_tool_info(manifest, &snapshot, &tool, tool_def).await)
}

fn validate_managed_tool_id(manifest: &ManagedToolsManifest, tool: &str) -> Result<(), String> {
    if manifest.tools.contains_key(tool) {
        Ok(())
    } else {
        Err(format!(
            "Tool '{tool}' is not defined in the managed tools manifest"
        ))
    }
}

#[tauri::command]
pub fn cancel_managed_tool_download(
    registry: State<'_, DownloadRegistry>,
    tool: String,
    request_id: String,
) -> Result<(), String> {
    registry.cancel(&tool, &request_id)
}

pub fn context(files: Vec<String>) -> Result<DragContext, String> {
    Ok(DragContext {
        platform: Platform::current().ok_or("Unsupported platform")?,
        files: files.into_iter().map(PathBuf::from).collect(),
    })
}

#[test]
fn targeted_dependencies_follow_only_enabled_reachable_steps_once() {
    let action =
        ActionRegistry::parse_manifest(include_str!("../../shared/fixtures/valid-process.json"))
            .unwrap();
    let mut root = action.clone();
    root.id = "root".into();
    root.executor = ExecutorConfig::Pipeline {
        steps: vec!["nested".into(), "disabled".into(), "missing".into()],
        timeout_seconds: 30,
    };
    let mut nested = root.clone();
    nested.id = "nested".into();
    nested.executor = ExecutorConfig::Pipeline {
        steps: vec!["root".into(), action.id.clone(), action.id.clone()],
        timeout_seconds: 30,
    };
    let mut disabled = action.clone();
    disabled.id = "disabled".into();
    disabled.enabled = false;
    let mut unrelated = action.clone();
    unrelated.id = "unrelated".into();
    let actions = [action, root, nested, disabled, unrelated];
    assert_eq!(
        dependency_actions(&actions, Some("root")),
        vec![&actions[0]]
    );
    assert_eq!(dependency_actions(&actions, None).len(), actions.len());
    assert!(dependency_actions(&actions, Some("missing")).is_empty());
}

#[cfg(test)]
mod managed_tool_tests {
    use super::{
        build_managed_tool_info, validate_managed_tool_id, AppSettings, DownloadRegistry,
        ManagedToolsManifest, ToolSource,
    };

    // A copy of ffmpeg on the PATH has priority. The test then checks the system case.
    #[test]
    fn an_older_managed_version_is_not_reported_as_a_system_tool() {
        let temp = tempfile::tempdir().unwrap();
        let manifest = ManagedToolsManifest::load_embedded().unwrap();
        let platform = ManagedToolsManifest::current_platform_key().unwrap();
        let definition = &manifest.tools["ffmpeg"];
        let binary = temp
            .path()
            .join("ffmpeg/0.0.1")
            .join(&definition.platforms[platform].binary_path);
        std::fs::create_dir_all(binary.parent().unwrap()).unwrap();
        std::fs::write(&binary, "").unwrap();
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            std::fs::set_permissions(&binary, std::fs::Permissions::from_mode(0o755)).unwrap();
        }
        let settings = AppSettings {
            managed_tools_dir: Some(temp.path().to_path_buf()),
            ..Default::default()
        };

        let info = tauri::async_runtime::block_on(build_managed_tool_info(
            manifest, &settings, "ffmpeg", definition,
        ));
        let path = std::path::PathBuf::from(info.installed_path.unwrap());
        let expected = if path.starts_with(temp.path()) {
            ToolSource::Managed
        } else {
            ToolSource::System
        };
        assert_eq!(info.status, expected);
    }

    #[test]
    fn managed_tool_operation_remains_reserved_through_cancellation() {
        let registry = DownloadRegistry::default();
        let first = registry.begin("ffmpeg", Some("first")).unwrap();
        let token = first.token.as_ref().unwrap();
        assert!(registry.begin("ffmpeg", Some("second")).is_err());
        assert!(registry.begin("ffmpeg", None).is_err());
        assert!(registry.begin("imagemagick", Some("separate")).is_ok());

        registry.cancel("ffmpeg", "second").unwrap();
        assert!(!token.is_cancelled());
        registry.cancel("ffmpeg", "first").unwrap();
        assert!(token.is_cancelled());
        assert!(registry.begin("ffmpeg", Some("second")).is_err());

        drop(first);
        let next = registry.begin("ffmpeg", Some("second")).unwrap();
        registry.cancel("ffmpeg", "first").unwrap();
        assert!(!next.token.as_ref().unwrap().is_cancelled());
    }

    #[test]
    fn uninstall_guard_rejects_ids_missing_from_embedded_manifest() {
        let manifest = ManagedToolsManifest::load_embedded().unwrap();

        assert!(validate_managed_tool_id(manifest, "ffmpeg").is_ok());
        assert!(validate_managed_tool_id(manifest, "../outside").is_err());
    }
}

#[tauri::command]
pub fn list_actions(state: State<'_, Actions>) -> Result<ActionSnapshot, String> {
    state.registry.snapshot().map_err(|error| error.to_string())
}

#[tauri::command]
pub fn save_action(
    state: State<'_, Actions>,
    action: ActionDescriptor,
    expected: ActionDescriptor,
) -> Result<(), String> {
    state
        .registry
        .save_action_if_unchanged(&action, &expected)
        .map_err(|error| error.to_string())
}

#[tauri::command]
pub fn reorder_actions(state: State<'_, Actions>, ordered_ids: Vec<String>) -> Result<(), String> {
    state
        .registry
        .reorder_actions(&ordered_ids)
        .map_err(|error| error.to_string())
}

#[tauri::command]
pub fn create_action(state: State<'_, Actions>, action: ActionDescriptor) -> Result<(), String> {
    let manifest = serde_json::to_string(&action).map_err(|error| error.to_string())?;
    state
        .registry
        .import_action(&manifest)
        .map(|_| ())
        .map_err(|error| error.to_string())
}

#[tauri::command]
pub fn delete_action(state: State<'_, Actions>, id: String) -> Result<(), String> {
    state
        .registry
        .delete_action(&id)
        .map_err(|error| error.to_string())
}

#[tauri::command]
pub fn duplicate_action(state: State<'_, Actions>, id: String) -> Result<ActionDescriptor, String> {
    let new_id = ActionRegistry::next_duplicate_id(&id);
    state
        .registry
        .duplicate_action(&id, new_id)
        .map_err(|error| error.to_string())
}

#[tauri::command]
pub fn match_actions(
    state: State<'_, Actions>,
    files: Vec<String>,
) -> Result<Vec<ActionDescriptor>, String> {
    Ok(state.registry.available_actions(&context(files)?))
}

#[tauri::command]
pub fn claim_drag_action(
    app: AppHandle,
    state: State<'_, Actions>,
    action_id: String,
    files: Vec<String>,
    drag_session: u64,
) -> Result<(), String> {
    let invocation = ActionInvocation {
        action_id,
        context: context(files)?,
    };
    let action = state
        .registry
        .get_action(&invocation.action_id)
        .ok_or("Action was removed")?;
    if !action.matches(&invocation.context) {
        return Err("This action does not match the selected files".into());
    }
    app.state::<windows::WheelState>()
        .lock()
        .unwrap_or_else(PoisonError::into_inner)
        .claim_drop(drag_session, invocation)
}

#[tauri::command]
pub fn invoke_action(
    app: AppHandle,
    state: State<'_, Actions>,
    action_id: String,
    files: Vec<String>,
    drag_session: Option<u64>,
) -> Result<String, String> {
    let context = context(files)?;
    let action = state
        .registry
        .get_action(&action_id)
        .ok_or("Action was removed")?;
    if !action.matches(&context) {
        return Err("This action does not match the selected files".into());
    }
    let invocation = ActionInvocation { action_id, context };
    let invocation = if let Some(session) = drag_session {
        app.state::<windows::WheelState>()
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .take_invocation(session, invocation)?
    } else {
        invocation
    };
    let total = match action.matching.cardinality {
        bergamot_core::Cardinality::Each => invocation.context.files.len(),
        _ => 1,
    };
    jobs::start(
        app,
        state.dispatcher.clone(),
        invocation,
        action.label,
        total,
    )
}

#[tauri::command]
pub fn open_actions_folder(app: AppHandle, state: State<'_, Actions>) -> Result<(), String> {
    app.opener()
        .open_path(state.directory.to_string_lossy().into_owned(), None::<&str>)
        .map_err(|error| error.to_string())
}

#[tauri::command]
pub fn open_third_party_licenses(app: AppHandle) -> Result<(), String> {
    let path = app
        .path()
        .resolve(
            "THIRD_PARTY_LICENSES.txt",
            tauri::path::BaseDirectory::Resource,
        )
        .map_err(|error| format!("Could not resolve third-party license notices: {error}"))?;
    if !path.is_file() {
        return Err("The third-party license notice file is missing from this installation".into());
    }
    app.opener()
        .open_path(path.to_string_lossy().into_owned(), None::<&str>)
        .map_err(|error| error.to_string())
}

#[tauri::command]
pub fn present_wheel(
    app: AppHandle,
    state: State<'_, Actions>,
    files: Vec<String>,
    x: Option<f64>,
    y: Option<f64>,
) -> Result<(), String> {
    let position = match (x, y) {
        (Some(x), Some(y)) if x.is_finite() && y.is_finite() => {
            Some(PhysicalPosition::new(x, y).into())
        }
        (None, None) => None,
        _ => return Err("Provide both wheel coordinates in physical screen pixels".into()),
    };
    present_files(&app, &state, files, position, windows::WheelMode::Select)
}

pub fn present_files(
    app: &AppHandle,
    state: &Actions,
    files: Vec<String>,
    position: Option<Position>,
    mode: windows::WheelMode,
) -> Result<(), String> {
    let actions = state.registry.available_actions(&context(files.clone())?);
    windows::show_wheel(app, files, actions, position, mode).map_err(|error| error.to_string())
}

#[tauri::command]
pub fn wheel_state(state: State<'_, windows::WheelState>) -> windows::WheelPresentation {
    state
        .lock()
        .unwrap_or_else(PoisonError::into_inner)
        .presentation
        .clone()
}
