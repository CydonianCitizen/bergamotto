use std::io;

#[cfg(any(target_os = "linux", test))]
use std::path::Path;
#[cfg(target_os = "linux")]
use std::path::PathBuf;

#[cfg(any(target_os = "linux", test))]
use crate::autostart::{escape_desktop_exec_arg, APP_IDENTIFIER};

pub fn is_supported() -> bool {
    cfg!(target_os = "linux")
}

pub fn is_installed() -> bool {
    #[cfg(target_os = "linux")]
    {
        service_menu_path().is_ok_and(|path| path.is_file())
    }
    #[cfg(not(target_os = "linux"))]
    {
        false
    }
}

pub fn set_installed(enabled: bool) -> io::Result<()> {
    #[cfg(target_os = "linux")]
    {
        let path = service_menu_path()?;
        let exe = if enabled {
            crate::autostart::current_executable()?
        } else {
            PathBuf::new()
        };
        apply_dolphin_service_menu(&path, &exe, enabled)
    }
    #[cfg(not(target_os = "linux"))]
    {
        let _ = enabled;
        Err(io::Error::new(
            io::ErrorKind::Unsupported,
            "Dolphin context menu integration is only available on Linux",
        ))
    }
}

#[cfg(target_os = "linux")]
fn service_menu_path() -> io::Result<PathBuf> {
    let data_dir = std::env::var_os("XDG_DATA_HOME")
        .filter(|value| !value.is_empty())
        .map(PathBuf::from)
        .filter(|path| path.is_absolute())
        .or_else(|| {
            std::env::var_os("HOME").map(|home| PathBuf::from(home).join(".local").join("share"))
        })
        .ok_or_else(|| {
            io::Error::new(
                io::ErrorKind::NotFound,
                "Could not determine XDG data directory",
            )
        })?;
    Ok(data_dir
        .join("kio")
        .join("servicemenus")
        .join(format!("{APP_IDENTIFIER}.desktop")))
}

#[cfg(any(target_os = "linux", test))]
fn dolphin_service_menu_entry(exe: &Path) -> io::Result<String> {
    let exec_path = escape_desktop_exec_arg(&exe.to_string_lossy())?;
    Ok(format!(
        "[Desktop Entry]\n\
         Type=Service\n\
         X-KDE-ServiceTypes=KonqPopupMenu/Plugin\n\
         MimeType=application/octet-stream;all/allfiles;inode/directory;\n\
         Actions=openInBergamotto;\n\
         X-KDE-Priority=TopLevel\n\
         \n\
         [Desktop Action openInBergamotto]\n\
         Name=Open in Bergamotto\n\
         Icon=bergamotto\n\
         Exec={exec_path} --radial-here %F\n"
    ))
}

#[cfg(any(target_os = "linux", test))]
fn apply_dolphin_service_menu(path: &Path, exe: &Path, enabled: bool) -> io::Result<()> {
    if !enabled {
        return match std::fs::remove_file(path) {
            Ok(()) => Ok(()),
            Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(()),
            Err(error) => Err(error),
        };
    }
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent)?;
    }
    let contents = dolphin_service_menu_entry(exe)?;
    std::fs::write(path, contents)?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        // KIO requires user service menu .desktop files to be marked executable.
        std::fs::set_permissions(path, std::fs::Permissions::from_mode(0o755))?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn dolphin_service_menu_formats_and_installs_with_exec_permissions() {
        let temp_dir =
            std::env::temp_dir().join(format!("bergamot-kio-test-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&temp_dir);
        let menu_file = temp_dir
            .join("kio")
            .join("servicemenus")
            .join(format!("{APP_IDENTIFIER}.desktop"));

        let exe = Path::new("/opt/Bergamotto App/bergamot");
        apply_dolphin_service_menu(&menu_file, exe, true).unwrap();
        let content = std::fs::read_to_string(&menu_file).unwrap();
        assert!(content.contains("Exec=\"/opt/Bergamotto App/bergamot\" --radial-here %F\n"));
        assert!(
            content.contains("MimeType=application/octet-stream;all/allfiles;inode/directory;\n")
        );
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let mode = std::fs::metadata(&menu_file).unwrap().permissions().mode() & 0o777;
            assert_eq!(mode, 0o755);
        }

        apply_dolphin_service_menu(&menu_file, exe, false).unwrap();
        assert!(!menu_file.exists());
        apply_dolphin_service_menu(&menu_file, exe, false).unwrap();

        let _ = std::fs::remove_dir_all(&temp_dir);
    }
}
