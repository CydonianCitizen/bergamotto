mod commands;
mod global_drag;
mod jobs;
mod packs;
mod windows;

use std::path::{Path, PathBuf};
use std::sync::Arc;

use bergamot_core::{ActionRegistry, Dispatcher, SettingsStore};
use directories::BaseDirs;
use tauri::{AppHandle, Emitter, Manager, WindowEvent};
use tauri_plugin_dialog::{DialogExt, MessageDialogKind};
use tauri_plugin_global_shortcut::{GlobalShortcutExt, Shortcut, ShortcutState};

use commands::Actions;

const INVALID_CLI_PATH: &str =
    "Bergamotto cannot open command-line paths that are not valid UTF-8.";

/// Reads a path or `file:` URI. URIs carry percent escapes and, on Windows, a leading slash.
fn file_path(text: &str) -> PathBuf {
    text.starts_with("file:/")
        .then(|| tauri::Url::parse(text).ok()?.to_file_path().ok())
        .flatten()
        .unwrap_or_else(|| PathBuf::from(text))
}

fn radial_files(args: impl IntoIterator<Item = String>, cwd: &Path) -> Option<Vec<PathBuf>> {
    let mut arguments = args.into_iter().skip(1);
    arguments.find(|arg| arg == "--radial-here")?;
    Some(arguments.map(|arg| cwd.join(file_path(&arg))).collect())
}

fn text_files(text: &str) -> Vec<PathBuf> {
    text.lines()
        .map(str::trim)
        .filter(|line| !line.is_empty())
        .map(file_path)
        .filter(|path| path.is_absolute() && path.exists())
        .collect()
}

fn clipboard_files(app: &AppHandle) -> Vec<PathBuf> {
    use tauri_plugin_clipboard_manager::ClipboardExt;
    // File managers copy a file list; its text form is missing or holds only file names.
    let files = arboard::Clipboard::new()
        .and_then(|mut clipboard| clipboard.get().file_list())
        .unwrap_or_default();
    if !files.is_empty() {
        return files;
    }
    app.clipboard()
        .read_text()
        .map(|text| text_files(&text))
        .unwrap_or_default()
}

fn parse_shortcut(input: &str) -> Result<Option<Shortcut>, String> {
    let input = input.trim();
    if input.is_empty() {
        return Ok(None);
    }
    input
        .parse::<Shortcut>()
        .map(Some)
        .map_err(|error| format!("Invalid shortcut '{input}': {error}"))
}

fn shortcut_error(shortcut: Shortcut, error: impl std::fmt::Display) -> String {
    let msg = error.to_string();
    let lower = msg.to_lowercase();
    if lower.contains("already") || lower.contains("conflict") || lower.contains("in use") {
        format!(
            "Conflict detected: '{shortcut}' is already in use by the OS or another application."
        )
    } else {
        format!("Failed to register shortcut '{shortcut}': {msg}")
    }
}

fn register_shortcut(app: &AppHandle, shortcut: Shortcut) -> Result<(), String> {
    app.global_shortcut()
        .on_shortcut(shortcut, |app, shortcut, event| {
            if event.state == ShortcutState::Pressed {
                let app_main = app.clone();
                let shortcut = *shortcut;
                let _ = app.run_on_main_thread(move || {
                    let settings = app_main.state::<Arc<SettingsStore>>().snapshot();
                    if parse_shortcut(&settings.global_shortcut) != Ok(Some(shortcut)) {
                        return;
                    }
                    let files = clipboard_files(&app_main);
                    let file_strings: Vec<String> = files
                        .iter()
                        .map(|path| path.to_string_lossy().into_owned())
                        .collect();
                    let _ = commands::present_files(
                        &app_main,
                        &app_main.state(),
                        file_strings,
                        windows::cursor_position(&app_main),
                        windows::WheelMode::Select,
                    );
                });
            }
        })
        .map_err(|error| shortcut_error(shortcut, error))
}

#[derive(Debug, PartialEq, Eq)]
enum ActivationMode {
    Clipboard,
    RadialHere(Vec<PathBuf>),
    Silent,
    Studio,
}

fn activation_mode(args: impl IntoIterator<Item = String>, cwd: &Path) -> ActivationMode {
    let raw_args: Vec<String> = args.into_iter().collect();
    if raw_args.iter().any(|arg| arg == "--radial-clipboard") {
        return ActivationMode::Clipboard;
    }
    if let Some(files) = radial_files(raw_args.iter().cloned(), cwd) {
        return ActivationMode::RadialHere(files);
    }
    if raw_args
        .iter()
        .any(|arg| arg == os_adapter::autostart::SILENT_ARG)
    {
        return ActivationMode::Silent;
    }
    ActivationMode::Studio
}

fn activate(app: &AppHandle, mode: ActivationMode) -> Result<(), String> {
    let paths = match mode {
        ActivationMode::Clipboard => clipboard_files(app),
        ActivationMode::RadialHere(explicit) => {
            if explicit.is_empty() {
                clipboard_files(app)
            } else {
                explicit
            }
        }
        ActivationMode::Silent => return Ok(()),
        ActivationMode::Studio => {
            return windows::open_studio(app).map_err(|error| error.to_string())
        }
    };

    let files = paths
        .into_iter()
        .map(|path| path.into_os_string().into_string())
        .collect::<Result<Vec<_>, _>>()
        .map_err(|_| INVALID_CLI_PATH.to_owned())?;
    commands::present_files(
        app,
        &app.state(),
        files,
        windows::cursor_position(app),
        windows::WheelMode::Select,
    )
}

pub fn run() {
    // The single-instance plugin and wheel IPC both use UTF-8 strings.
    let Ok(args) = std::env::args_os()
        .map(std::ffi::OsString::into_string)
        .collect::<Result<Vec<_>, _>>()
    else {
        eprintln!("{INVALID_CLI_PATH}");
        std::process::exit(2);
    };
    if args.iter().any(|arg| arg == "--version" || arg == "-V") {
        println!("Bergamotto {}", env!("CARGO_PKG_VERSION"));
        return;
    }
    if args.iter().any(|arg| arg == "--help" || arg == "-h") {
        println!("Bergamotto {}", env!("CARGO_PKG_VERSION"));
        println!("A cross-platform radial action launcher\n");
        println!("Usage: bergamot [OPTIONS] [FILES...]\n");
        println!("Options:");
        println!("  -V, --version            Print version information");
        println!("  -h, --help               Print help information");
        println!(
            "  --silent                 Start in the system tray without opening Action Studio"
        );
        println!("  --radial-here <files...> Open radial wheel with specified files");
        println!("  --radial-clipboard       Open radial wheel with files from clipboard (ideal for Wayland hotkeys)");
        return;
    }

    let cwd = match std::env::current_dir() {
        Ok(cwd) => cwd,
        Err(error) => {
            eprintln!("Bergamotto could not read the current directory: {error}");
            std::process::exit(2);
        }
    };
    let mode = activation_mode(args, &cwd);
    if matches!(&mode, ActivationMode::RadialHere(paths) if paths.iter().any(|path| path.to_str().is_none()))
    {
        eprintln!("{INVALID_CLI_PATH}");
        std::process::exit(2);
    }

    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, args, cwd| {
            let app = app.clone();
            let handle = app.clone();
            let _ = handle.run_on_main_thread(move || {
                if let Err(error) = activate(&app, activation_mode(args, Path::new(&cwd))) {
                    eprintln!("Could not activate Bergamotto: {error}");
                }
            });
        }))
        .plugin(tauri_plugin_dialog::init())
        .plugin(
            tauri_plugin_opener::Builder::new()
                .open_js_links_on_click(false)
                .build(),
        )
        .plugin(tauri_plugin_clipboard_manager::init())
        .plugin(tauri_plugin_global_shortcut::Builder::new().build())
        .manage(windows::WheelState::default())
        .manage(os_adapter::MonitorControl::default())
        .manage(jobs::Jobs::default())
        .manage(commands::DownloadRegistry::default())
        .setup(move |app| {
            let dirs =
                BaseDirs::new().ok_or_else(|| std::io::Error::other("No user config directory"))?;
            let name = if cfg!(target_os = "linux") {
                "bergamot"
            } else {
                "Bergamot"
            };
            let config = dirs.config_dir().join(name);
            let settings = Arc::new(SettingsStore::open(config.join("settings.json"))?);
            if let Some(backup) = settings.rejected_file() {
                app.dialog()
                    .message(format!(
                        "Bergamotto could not read its settings, so it started with the defaults.\n\nYour previous file was kept as {}.",
                        backup.display()
                    ))
                    .title("Settings were reset")
                    .kind(MessageDialogKind::Warning)
                    .show(|_| {});
            }
            let initial = settings.snapshot();
            app.manage(settings.clone());
            app.state::<os_adapter::MonitorControl>().configure(
                initial.global_hook_enabled,
                global_drag::native_modifier(initial.modifier_key),
            );
            let directory = config.join("actions");
            let handle = app.handle().clone();
            let registry = Arc::new(ActionRegistry::open_with_reload_handler(
                &directory,
                move || {
                    let _ = handle.emit("actions:updated", ());
                },
            )?);
            let dispatcher = Arc::new(Dispatcher::new(registry.clone())?.with_settings(settings));
            app.manage(Actions {
                directory,
                registry,
                dispatcher,
            });

            windows::create_tray(app.handle())?;
            global_drag::start(app.handle())?;
            if let Err(error) = parse_shortcut(&initial.global_shortcut).and_then(|shortcut| {
                shortcut.map_or(Ok(()), |key| register_shortcut(app.handle(), key))
            }) {
                eprintln!("Notice: Could not bind the global shortcut: {error}");
            }
            activate(app.handle(), mode).map_err(std::io::Error::other)?;
            Ok(())
        })
        .on_window_event(|window, event| {
            if window.label() == "wheel" {
                global_drag::on_wheel_event(window.app_handle(), event);
            }
            if let WindowEvent::CloseRequested { api, .. } = event {
                api.prevent_close();
                let _ = window.hide();
            }
        })
        .invoke_handler(tauri::generate_handler![
            commands::list_actions,
            commands::save_action,
            commands::reorder_actions,
            commands::create_action,
            commands::delete_action,
            commands::duplicate_action,
            commands::set_secret,
            commands::has_secret,
            commands::delete_secret,
            commands::get_settings,
            commands::save_settings,
            commands::test_global_shortcut,
            commands::get_file_manager_menu_status,
            commands::set_file_manager_menu_enabled,
            commands::check_action_dependencies,
            commands::get_managed_tools_status,
            commands::install_managed_tool,
            commands::uninstall_managed_tool,
            commands::cancel_managed_tool_download,
            packs::read_action_pack,
            packs::preview_action_pack,
            packs::import_action_pack,
            packs::export_action_pack,
            commands::match_actions,
            commands::claim_drag_action,
            commands::invoke_action,
            commands::open_actions_folder,
            commands::open_third_party_licenses,
            commands::present_wheel,
            commands::wheel_state,
            global_drag::toggle_global_drag,
            global_drag::close_drag_wheel,
            global_drag::prepare_wheel_consent,
            jobs::cancel_job,
            jobs::dismiss_job,
            jobs::job_snapshot,
            jobs::job_output
        ])
        .run(tauri::generate_context!())
        .expect("Bergamotto could not start");
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn radial_arguments_preserve_spaces_and_resolve_relative_paths() {
        let cwd = std::env::current_dir().unwrap();
        let sample_abs = if cfg!(windows) {
            PathBuf::from("C:\\tmp\\third.txt")
        } else {
            PathBuf::from("/tmp/third.txt")
        };
        let file_uri = if cfg!(windows) {
            "file:///C:/tmp/third.txt".to_string()
        } else {
            "file:///tmp/third.txt".to_string()
        };
        let args = [
            "bergamot".to_string(),
            "--radial-here".to_string(),
            "a b.txt".to_string(),
            "-second.txt".to_string(),
            file_uri,
        ];
        assert_eq!(
            radial_files(args, &cwd),
            Some(vec![
                cwd.join("a b.txt"),
                cwd.join("-second.txt"),
                sample_abs,
            ])
        );
        assert_eq!(radial_files(["bergamot".to_owned()], &cwd), None);
    }

    #[test]
    fn copied_text_accepts_paths_and_encoded_file_uris() {
        let temp = tempfile::tempdir().unwrap();
        let file = temp.path().join("caffè 100% #1.txt");
        std::fs::write(&file, "").unwrap();
        let uri = tauri::Url::from_file_path(&file).unwrap();
        assert!(uri.as_str().contains("%20"));
        let text = format!(
            "copy\n{uri}\r\n\n{}\n{}\nCargo.toml\n",
            file.display(),
            temp.path().join("missing.txt").display()
        );
        assert_eq!(text_files(&text), vec![file.clone(), file]);
    }

    #[test]
    fn activation_mode_handles_silent_flag_and_radial_commands() {
        let cwd = std::env::current_dir().unwrap();
        assert_eq!(
            activation_mode(["bergamot".to_owned()], &cwd),
            ActivationMode::Studio
        );
        assert_eq!(
            activation_mode(["bergamot".to_owned(), "--silent".to_owned()], &cwd),
            ActivationMode::Silent
        );
        assert_eq!(
            activation_mode(
                [
                    "bergamot".to_owned(),
                    "--silent".to_owned(),
                    "--radial-clipboard".to_owned()
                ],
                &cwd
            ),
            ActivationMode::Clipboard
        );
        assert_eq!(
            activation_mode(
                [
                    "bergamot".to_owned(),
                    "--radial-here".to_owned(),
                    "file.txt".to_owned()
                ],
                &cwd
            ),
            ActivationMode::RadialHere(vec![cwd.join("file.txt")])
        );
    }
}
