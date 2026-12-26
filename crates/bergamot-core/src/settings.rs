use std::collections::HashMap;
use std::fs;
use std::io;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, PoisonError};

use serde::{Deserialize, Serialize};
use thiserror::Error;

#[derive(Clone, Copy, Debug, Default, Deserialize, PartialEq, Eq, Serialize)]
pub enum ModifierKey {
    #[default]
    Shift,
    Ctrl,
    Alt,
    #[serde(rename = "Alt+Shift", alias = "AltShift")]
    AltShift,
    #[serde(rename = "Ctrl+Shift", alias = "CtrlShift")]
    CtrlShift,
    #[serde(rename = "Ctrl+Alt", alias = "CtrlAlt")]
    CtrlAlt,
}

impl std::fmt::Display for ModifierKey {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::Shift => write!(f, "Shift"),
            Self::Ctrl => write!(f, "Ctrl"),
            Self::Alt => write!(f, "Alt"),
            Self::AltShift => write!(f, "Alt+Shift"),
            Self::CtrlShift => write!(f, "Ctrl+Shift"),
            Self::CtrlAlt => write!(f, "Ctrl+Alt"),
        }
    }
}

#[derive(Clone, Debug, Deserialize, PartialEq, Eq, Serialize)]
#[serde(default, rename_all = "camelCase")]
pub struct AppSettings {
    pub global_hook_enabled: bool,
    pub modifier_key: ModifierKey,
    pub global_shortcut: String,
    pub custom_paths: Vec<String>,
    pub tool_overrides: HashMap<String, String>,
    pub managed_tools_dir: Option<PathBuf>,
    pub launch_at_startup: bool,
    pub launch_silently: bool,
}

impl Default for AppSettings {
    fn default() -> Self {
        Self {
            global_hook_enabled: true,
            modifier_key: ModifierKey::Shift,
            global_shortcut: "Alt+Shift+Space".to_string(),
            custom_paths: Vec::new(),
            tool_overrides: HashMap::new(),
            managed_tools_dir: None,
            launch_at_startup: false,
            launch_silently: false,
        }
    }
}

impl AppSettings {
    pub fn managed_tools_dir(&self) -> Option<PathBuf> {
        self.managed_tools_dir
            .clone()
            .or_else(crate::managed_tools::default_managed_tools_dir)
    }

    fn validate(&self) -> Result<(), SettingsError> {
        if self.custom_paths.iter().any(|path| !absolute_path(path)) {
            return Err(SettingsError::Invalid(
                "Custom paths must be absolute directories",
            ));
        }
        std::env::join_paths(&self.custom_paths)
            .map_err(|_| SettingsError::Invalid("A custom directory contains a PATH separator"))?;
        if self.tool_overrides.iter().any(|(tool, path)| {
            tool.trim().is_empty() || tool.contains('\0') || !absolute_path(path)
        }) {
            return Err(SettingsError::Invalid(
                "Tool overrides need a tool name and an absolute executable path",
            ));
        }
        Ok(())
    }
}

fn absolute_path(path: &str) -> bool {
    !path.contains('\0') && Path::new(path).is_absolute()
}

fn parse(json: &[u8]) -> Result<AppSettings, SettingsError> {
    let settings: AppSettings = serde_json::from_slice(json)?;
    settings.validate()?;
    Ok(settings)
}

fn unused_backup_path(path: &Path) -> PathBuf {
    let mut backup = path.with_extension("invalid.json");
    let mut number = 2;
    while backup.exists() {
        backup = path.with_extension(format!("invalid-{number}.json"));
        number += 1;
    }
    backup
}

#[derive(Debug, Error)]
pub enum SettingsError {
    #[error("Could not access settings.json: {0}")]
    Io(#[from] io::Error),
    #[error("Invalid settings.json: {0}")]
    Json(#[from] serde_json::Error),
    #[error("{0}")]
    Invalid(&'static str),
}

pub struct SettingsStore {
    path: PathBuf,
    current: Mutex<AppSettings>,
    rejected_file: Option<PathBuf>,
}

impl SettingsStore {
    /// Opens the settings. An unusable file is renamed and replaced by the defaults,
    /// so a bad edit cannot stop the app from starting.
    pub fn open(path: impl Into<PathBuf>) -> Result<Self, SettingsError> {
        let path = path.into();
        let mut rejected_file = None;
        let settings = match fs::read(&path) {
            Ok(json) => match parse(&json) {
                Ok(settings) => settings,
                Err(error) => {
                    let backup = unused_backup_path(&path);
                    fs::rename(&path, &backup)?;
                    eprintln!("{error}. The file was kept as {}", backup.display());
                    rejected_file = Some(backup);
                    AppSettings::default()
                }
            },
            Err(error) if error.kind() == io::ErrorKind::NotFound => AppSettings::default(),
            Err(error) => return Err(error.into()),
        };
        Ok(Self {
            path,
            current: Mutex::new(settings),
            rejected_file,
        })
    }

    /// Where the previous settings were moved, if `open` could not use them.
    pub fn rejected_file(&self) -> Option<&Path> {
        self.rejected_file.as_deref()
    }

    pub fn snapshot(&self) -> AppSettings {
        self.current
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .clone()
    }

    pub fn update(
        &self,
        change: impl FnOnce(&mut AppSettings),
    ) -> Result<AppSettings, SettingsError> {
        let mut current = self.current.lock().unwrap_or_else(PoisonError::into_inner);
        let mut next = current.clone();
        change(&mut next);
        next.validate()?;

        let directory = self
            .path
            .parent()
            .filter(|path| !path.as_os_str().is_empty())
            .unwrap_or_else(|| Path::new("."));
        fs::create_dir_all(directory)?;
        let mut contents = serde_json::to_vec_pretty(&next)?;
        contents.push(b'\n');
        crate::write_atomic(&self.path, &contents, true)?;
        *current = next.clone();
        Ok(next)
    }
}
