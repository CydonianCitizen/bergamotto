use std::io;
use std::path::{Path, PathBuf};

pub const SILENT_ARG: &str = "--silent";
#[cfg(any(target_os = "linux", target_os = "macos", test))]
pub(crate) const APP_IDENTIFIER: &str = "io.github.cydoniancitizen.bergamotto";

/// Configures whether Bergamotto launches automatically at user login and, when enabled,
/// whether it starts silently in the system tray without opening Action Studio.
pub fn set_enabled(enabled: bool, silent: bool) -> io::Result<()> {
    #[cfg(target_os = "linux")]
    {
        set_linux_autostart(enabled, silent)
    }
    #[cfg(target_os = "macos")]
    {
        set_macos_autostart(enabled, silent)
    }
    #[cfg(target_os = "windows")]
    {
        set_windows_autostart(enabled, silent)
    }
    #[cfg(not(any(target_os = "linux", target_os = "macos", target_os = "windows")))]
    {
        let _ = (enabled, silent);
        Err(io::Error::new(
            io::ErrorKind::Unsupported,
            "Startup launch is not supported on this platform",
        ))
    }
}

#[cfg(any(target_os = "linux", target_os = "macos", target_os = "windows"))]
pub(crate) fn current_executable() -> io::Result<PathBuf> {
    #[cfg(target_os = "linux")]
    if let Some(appimage) = std::env::var_os("APPIMAGE").filter(|value| !value.is_empty()) {
        let path = PathBuf::from(appimage);
        if path.is_absolute() {
            return Ok(path);
        }
    }
    std::env::current_exe()
}

#[cfg(any(target_os = "linux", test))]
pub(crate) fn escape_desktop_exec_arg(arg: &str) -> io::Result<String> {
    if arg.contains(['\0', '\n', '\r']) {
        return Err(io::Error::new(
            io::ErrorKind::InvalidInput,
            "Executable path contains invalid control characters",
        ));
    }
    let mut escaped = String::with_capacity(arg.len() + 2);
    escaped.push('"');
    for ch in arg.chars() {
        match ch {
            // The Exec quoting adds one backslash. Desktop entry strings use the backslash
            // as an escape character too, so each backslash is written twice.
            '\\' => escaped.push_str(r"\\\\"),
            '"' | '`' | '$' => {
                escaped.push_str(r"\\");
                escaped.push(ch);
            }
            '%' => escaped.push_str("%%"),
            _ => escaped.push(ch),
        }
    }
    escaped.push('"');
    Ok(escaped)
}

#[cfg(any(target_os = "linux", test))]
fn desktop_entry(exe: &Path, silent: bool) -> io::Result<String> {
    let exec_path = escape_desktop_exec_arg(&exe.to_string_lossy())?;
    let exec_line = if silent {
        format!("{exec_path} {SILENT_ARG}")
    } else {
        exec_path
    };
    Ok(format!(
        "[Desktop Entry]\n\
         Type=Application\n\
         Version=1.0\n\
         Name=Bergamotto\n\
         Comment=Radial action launcher for rapid file workflows\n\
         Exec={exec_line}\n\
         Icon=bergamotto\n\
         Terminal=false\n\
         Categories=Utility;\n\
         X-GNOME-Autostart-enabled=true\n"
    ))
}

#[cfg(any(target_os = "linux", test))]
fn apply_desktop_autostart(
    autostart_dir: &Path,
    exe: &Path,
    enabled: bool,
    silent: bool,
) -> io::Result<()> {
    let desktop_path = autostart_dir.join(format!("{APP_IDENTIFIER}.desktop"));
    if !enabled {
        return match std::fs::remove_file(desktop_path) {
            Ok(()) => Ok(()),
            Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(()),
            Err(error) => Err(error),
        };
    }
    std::fs::create_dir_all(autostart_dir)?;
    let contents = desktop_entry(exe, silent)?;
    std::fs::write(desktop_path, contents)
}

#[cfg(target_os = "linux")]
fn linux_autostart_dir() -> io::Result<PathBuf> {
    let config_dir = std::env::var_os("XDG_CONFIG_HOME")
        .filter(|value| !value.is_empty())
        .map(PathBuf::from)
        .filter(|path| path.is_absolute())
        .or_else(|| std::env::var_os("HOME").map(|home| PathBuf::from(home).join(".config")))
        .ok_or_else(|| {
            io::Error::new(
                io::ErrorKind::NotFound,
                "Could not determine XDG config directory",
            )
        })?;
    Ok(config_dir.join("autostart"))
}

#[cfg(target_os = "linux")]
fn set_linux_autostart(enabled: bool, silent: bool) -> io::Result<()> {
    let autostart_dir = linux_autostart_dir()?;
    let exe = if enabled {
        current_executable()?
    } else {
        PathBuf::new()
    };
    apply_desktop_autostart(&autostart_dir, &exe, enabled, silent)
}

#[cfg(any(target_os = "macos", test))]
fn escape_xml(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    for ch in input.chars() {
        match ch {
            '&' => out.push_str("&amp;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            '"' => out.push_str("&quot;"),
            '\'' => out.push_str("&apos;"),
            _ => out.push(ch),
        }
    }
    out
}

#[cfg(any(target_os = "macos", test))]
fn launch_agent_plist(exe: &Path, silent: bool) -> io::Result<String> {
    let exe_str = exe.to_string_lossy();
    if exe_str.contains(['\0', '\n', '\r']) {
        return Err(io::Error::new(
            io::ErrorKind::InvalidInput,
            "Executable path contains invalid control characters",
        ));
    }
    let escaped_exe = escape_xml(&exe_str);
    let silent_item = if silent {
        format!("\n    <string>{SILENT_ARG}</string>")
    } else {
        String::new()
    };
    Ok(format!(
        "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n\
         <!DOCTYPE plist PUBLIC \"-//Apple//DTD PLIST 1.0//EN\" \"http://www.apple.com/DTDs/PropertyList-1.0.dtd\">\n\
         <plist version=\"1.0\">\n\
         <dict>\n\
           <key>Label</key>\n\
           <string>{APP_IDENTIFIER}</string>\n\
           <key>ProgramArguments</key>\n\
           <array>\n\
             <string>{escaped_exe}</string>{silent_item}\n\
           </array>\n\
           <key>RunAtLoad</key>\n\
           <true/>\n\
           <key>KeepAlive</key>\n\
           <false/>\n\
         </dict>\n\
         </plist>\n"
    ))
}

#[cfg(target_os = "macos")]
fn set_macos_autostart(enabled: bool, silent: bool) -> io::Result<()> {
    let home = std::env::var_os("HOME").ok_or_else(|| {
        io::Error::new(
            io::ErrorKind::NotFound,
            "Could not determine HOME directory",
        )
    })?;
    let agents_dir = PathBuf::from(home).join("Library").join("LaunchAgents");
    let plist_path = agents_dir.join(format!("{APP_IDENTIFIER}.plist"));
    if !enabled {
        return match std::fs::remove_file(plist_path) {
            Ok(()) => Ok(()),
            Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(()),
            Err(error) => Err(error),
        };
    }
    let exe = current_executable()?;
    let contents = launch_agent_plist(&exe, silent)?;
    std::fs::create_dir_all(&agents_dir)?;
    std::fs::write(plist_path, contents)
}

#[cfg(any(target_os = "windows", test))]
fn windows_run_command(exe: &Path, silent: bool) -> String {
    let raw = exe.to_string_lossy();
    let normalized = if let Some(unc) = raw.strip_prefix(r"\\?\UNC\") {
        format!(r"\\{unc}")
    } else if let Some(local) = raw.strip_prefix(r"\\?\") {
        local.to_string()
    } else {
        raw.into_owned()
    };
    if silent {
        format!("\"{normalized}\" {SILENT_ARG}")
    } else {
        format!("\"{normalized}\"")
    }
}

#[cfg(target_os = "windows")]
fn set_windows_autostart(enabled: bool, silent: bool) -> io::Result<()> {
    use windows::core::w;
    use windows::Win32::Foundation::{ERROR_FILE_NOT_FOUND, ERROR_SUCCESS, WIN32_ERROR};
    use windows::Win32::System::Registry::{
        RegCloseKey, RegCreateKeyW, RegDeleteValueW, RegOpenKeyExW, RegSetValueExW, HKEY,
        HKEY_CURRENT_USER, KEY_SET_VALUE, REG_SZ,
    };

    const RUN_SUBKEY: windows::core::PCWSTR = w!(r"Software\Microsoft\Windows\CurrentVersion\Run");
    const VALUE_NAME: windows::core::PCWSTR = w!("Bergamotto");

    struct RegKey(HKEY);
    impl Drop for RegKey {
        fn drop(&mut self) {
            // SAFETY: Handle was opened or created by Win32 registry APIs and is closed once.
            unsafe {
                let _ = RegCloseKey(self.0);
            }
        }
    }

    fn win32_err(err: WIN32_ERROR) -> io::Error {
        io::Error::from_raw_os_error(err.0 as i32)
    }

    if !enabled {
        let mut raw_key = HKEY::default();
        // SAFETY: Output HKEY pointer is valid writable stack storage.
        let status = unsafe {
            RegOpenKeyExW(
                HKEY_CURRENT_USER,
                RUN_SUBKEY,
                None,
                KEY_SET_VALUE,
                &mut raw_key,
            )
        };
        if status == ERROR_FILE_NOT_FOUND {
            return Ok(());
        }
        if status != ERROR_SUCCESS {
            return Err(win32_err(status));
        }
        let key = RegKey(raw_key);
        // SAFETY: `key.0` is an open registry key with KEY_SET_VALUE access.
        let delete_status = unsafe { RegDeleteValueW(key.0, VALUE_NAME) };
        return if delete_status == ERROR_SUCCESS || delete_status == ERROR_FILE_NOT_FOUND {
            Ok(())
        } else {
            Err(win32_err(delete_status))
        };
    }

    let exe = current_executable()?;
    let command = windows_run_command(&exe, silent);
    let mut wide: Vec<u16> = command.encode_utf16().collect();
    wide.push(0);
    let bytes: Vec<u8> = wide.into_iter().flat_map(u16::to_le_bytes).collect();

    let mut raw_key = HKEY::default();
    // SAFETY: Output HKEY pointer is valid writable stack storage.
    let status = unsafe { RegCreateKeyW(HKEY_CURRENT_USER, RUN_SUBKEY, &mut raw_key) };
    if status != ERROR_SUCCESS {
        return Err(win32_err(status));
    }
    let key = RegKey(raw_key);
    // SAFETY: `key.0` is an open registry key and `bytes` holds NUL-terminated UTF-16 REG_SZ data.
    let set_status = unsafe { RegSetValueExW(key.0, VALUE_NAME, None, REG_SZ, Some(&bytes)) };
    if set_status == ERROR_SUCCESS {
        Ok(())
    } else {
        Err(win32_err(set_status))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn desktop_entry_escapes_spaces_and_toggles_silent_flag() {
        let exe = Path::new("/opt/My Apps/bergamot$100%");
        let normal = desktop_entry(exe, false).unwrap();
        assert!(normal.contains("Exec=\"/opt/My Apps/bergamot\\\\$100%%\"\n"));
        assert!(!normal.contains("--silent"));

        let silent = desktop_entry(exe, true).unwrap();
        assert!(silent.contains("Exec=\"/opt/My Apps/bergamot\\\\$100%%\" --silent\n"));

        assert_eq!(
            escape_desktop_exec_arg(r#"a\b"c`d"#).unwrap(),
            r#""a\\\\b\\"c\\`d""#
        );
    }

    #[test]
    fn apply_desktop_autostart_creates_updates_and_removes_file() {
        let temp_dir =
            std::env::temp_dir().join(format!("bergamot-autostart-test-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&temp_dir);

        let exe = Path::new("/usr/bin/bergamot");
        apply_desktop_autostart(&temp_dir, exe, true, false).unwrap();
        let desktop_file = temp_dir.join(format!("{APP_IDENTIFIER}.desktop"));
        let content = std::fs::read_to_string(&desktop_file).unwrap();
        assert!(content.contains("Exec=\"/usr/bin/bergamot\"\n"));

        apply_desktop_autostart(&temp_dir, exe, true, true).unwrap();
        let silent_content = std::fs::read_to_string(&desktop_file).unwrap();
        assert!(silent_content.contains("Exec=\"/usr/bin/bergamot\" --silent\n"));

        apply_desktop_autostart(&temp_dir, exe, false, true).unwrap();
        assert!(!desktop_file.exists());
        apply_desktop_autostart(&temp_dir, exe, false, false).unwrap();

        let _ = std::fs::remove_dir_all(&temp_dir);
    }

    #[test]
    fn launch_agent_plist_escapes_xml_and_adds_silent_arg() {
        let exe = Path::new("/Applications/Bergamotto & Co.app/Contents/MacOS/bergamot");
        let normal = launch_agent_plist(exe, false).unwrap();
        assert!(normal.contains(
            "<string>/Applications/Bergamotto &amp; Co.app/Contents/MacOS/bergamot</string>"
        ));
        assert!(!normal.contains("--silent"));

        let silent = launch_agent_plist(exe, true).unwrap();
        assert!(silent.contains("<string>--silent</string>"));
    }

    #[test]
    fn windows_run_command_strips_verbatim_prefix_and_adds_silent_arg() {
        let exe = Path::new(r"\\?\C:\Program Files\Bergamotto\bergamot.exe");
        assert_eq!(
            windows_run_command(exe, false),
            r#""C:\Program Files\Bergamotto\bergamot.exe""#
        );
        assert_eq!(
            windows_run_command(exe, true),
            r#""C:\Program Files\Bergamotto\bergamot.exe" --silent"#
        );

        let unc = Path::new(r"\\?\UNC\server\share\bergamot.exe");
        assert_eq!(
            windows_run_command(unc, true),
            r#""\\server\share\bergamot.exe" --silent"#
        );
    }
}
