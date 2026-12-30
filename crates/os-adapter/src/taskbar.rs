//! Follows the Windows taskbar theme, which users can set apart from the app theme.

use windows::core::{w, Error, Owned, Result, PCWSTR};
use windows::Win32::Foundation::WAIT_OBJECT_0;
use windows::Win32::System::Registry::{
    RegGetValueW, RegNotifyChangeKeyValue, RegOpenKeyExW, HKEY, HKEY_CURRENT_USER, KEY_NOTIFY,
    KEY_QUERY_VALUE, REG_NOTIFY_CHANGE_LAST_SET, RRF_RT_REG_DWORD,
};
use windows::Win32::System::Threading::{CreateEventW, WaitForSingleObject, INFINITE};

const THEME_SUBKEY: PCWSTR = w!(r"Software\Microsoft\Windows\CurrentVersion\Themes\Personalize");
const VALUE_NAME: PCWSTR = w!("SystemUsesLightTheme");

/// Calls `on_change` from a background thread with whether the taskbar is light:
/// once at the start, then after each switch.
pub fn watch(on_change: impl Fn(bool) + Send + 'static) -> std::io::Result<()> {
    std::thread::Builder::new()
        .name("taskbar-theme".into())
        .spawn(move || {
            if let Err(error) = follow(THEME_SUBKEY, on_change) {
                eprintln!("Taskbar theme watcher stopped: {error}");
            }
        })?;
    Ok(())
}

fn follow(subkey: PCWSTR, on_change: impl Fn(bool)) -> Result<()> {
    let mut raw_key = HKEY::default();
    // SAFETY: Output HKEY pointer is valid writable stack storage. `Owned` closes the key once.
    let key = unsafe {
        let access = KEY_QUERY_VALUE | KEY_NOTIFY;
        RegOpenKeyExW(HKEY_CURRENT_USER, subkey, None, access, &mut raw_key).ok()?;
        Owned::new(raw_key)
    };
    // SAFETY: The new event handle has no other owner. `Owned` closes it once.
    let changed = unsafe { Owned::new(CreateEventW(None, false, false, None)?) };

    let mut previous = None;
    loop {
        // Subscribe before reading, so a switch between the two calls is not missed.
        // SAFETY: Both handles stay open for the whole loop.
        unsafe {
            RegNotifyChangeKeyValue(
                *key,
                false,
                REG_NOTIFY_CHANGE_LAST_SET,
                Some(*changed),
                true,
            )
        }
        .ok()?;
        let light = is_light(*key);
        if previous != Some(light) {
            on_change(light);
            previous = Some(light);
        }
        // SAFETY: `changed` is an open event handle.
        if unsafe { WaitForSingleObject(*changed, INFINITE) } != WAIT_OBJECT_0 {
            return Err(Error::from_thread());
        }
    }
}

/// Windows versions without this value have a dark taskbar.
fn is_light(key: HKEY) -> bool {
    let mut value = 0_u32;
    let mut size = size_of::<u32>() as u32;
    // SAFETY: `value` and `size` are writable and describe one DWORD.
    let status = unsafe {
        RegGetValueW(
            key,
            None,
            VALUE_NAME,
            RRF_RT_REG_DWORD,
            None,
            Some((&raw mut value).cast()),
            Some(&mut size),
        )
    };
    status.is_ok() && value != 0
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::Duration;
    use windows::Win32::System::Registry::{
        RegCreateKeyW, RegDeleteKeyW, RegSetValueExW, REG_DWORD,
    };

    #[test]
    fn reports_the_first_theme_and_each_switch() {
        const SUBKEY: PCWSTR = w!(r"Software\BergamottoTaskbarTest");
        let mut raw_key = HKEY::default();
        // SAFETY: Output HKEY pointer is valid writable stack storage.
        let key = unsafe {
            RegCreateKeyW(HKEY_CURRENT_USER, SUBKEY, &mut raw_key)
                .ok()
                .unwrap();
            Owned::new(raw_key)
        };
        let set = |value: u32| {
            // SAFETY: `key` is open and the data is one little-endian DWORD.
            unsafe {
                RegSetValueExW(
                    *key,
                    VALUE_NAME,
                    None,
                    REG_DWORD,
                    Some(&value.to_le_bytes()),
                )
            }
            .ok()
            .unwrap();
        };

        set(0);
        let (send, themes) = std::sync::mpsc::channel();
        std::thread::spawn(move || follow(SUBKEY, |light| send.send(light).unwrap()));
        let next = || themes.recv_timeout(Duration::from_secs(5));
        assert_eq!(next(), Ok(false));
        set(1);
        assert_eq!(next(), Ok(true));
        set(0);
        assert_eq!(next(), Ok(false));

        // SAFETY: The subkey was created by this test and has no children.
        unsafe { RegDeleteKeyW(HKEY_CURRENT_USER, SUBKEY) }
            .ok()
            .unwrap();
    }
}
