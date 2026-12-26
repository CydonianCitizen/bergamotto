use bergamot_core::{AppSettings, ModifierKey, SettingsStore};

#[test]
fn settings_round_trip_and_failed_updates_keep_previous_values() {
    let temp = tempfile::tempdir().unwrap();
    let file = temp.path().join("new config/settings.json");
    let settings = SettingsStore::open(&file).unwrap();
    assert_eq!(settings.snapshot(), AppSettings::default());
    let custom = AppSettings {
        global_hook_enabled: false,
        modifier_key: ModifierKey::Alt,
        global_shortcut: "Ctrl+Alt+B".into(),
        custom_paths: vec![temp.path().to_string_lossy().into_owned()],
        tool_overrides: [(
            "example-tool".into(),
            temp.path().join("test bin").to_string_lossy().into_owned(),
        )]
        .into(),
        managed_tools_dir: None,
        launch_at_startup: true,
        launch_silently: true,
    };
    settings
        .update(|settings| *settings = custom.clone())
        .unwrap();
    assert_eq!(SettingsStore::open(&file).unwrap().snapshot(), custom);
    assert!(settings
        .update(|settings| settings.custom_paths.push("relative/path".into()))
        .is_err());
    assert_eq!(settings.snapshot(), custom);
    assert_eq!(SettingsStore::open(&file).unwrap().snapshot(), custom);
    let json = std::fs::read_to_string(&file).unwrap();
    assert!(json.contains("\"globalHookEnabled\": false"));
    assert!(json.contains("\"modifierKey\": \"Alt\""));
    assert!(json.contains("\"launchAtStartup\": true"));
    assert!(json.contains("\"launchSilently\": true"));

    // Test two-key modifiers like Alt+Shift
    settings
        .update(|settings| settings.modifier_key = ModifierKey::AltShift)
        .unwrap();
    let json_dual = std::fs::read_to_string(&file).unwrap();
    assert!(json_dual.contains("\"modifierKey\": \"Alt+Shift\""));
    assert_eq!(
        SettingsStore::open(&file).unwrap().snapshot().modifier_key,
        ModifierKey::AltShift
    );
}

#[test]
fn older_settings_use_defaults_for_missing_fields() {
    let temp = tempfile::tempdir().unwrap();
    let file = temp.path().join("settings.json");
    std::fs::write(&file, r#"{"globalHookEnabled":false}"#).unwrap();
    assert_eq!(
        SettingsStore::open(file).unwrap().snapshot(),
        AppSettings {
            global_hook_enabled: false,
            ..AppSettings::default()
        }
    );
}

#[test]
fn unusable_settings_are_kept_aside_and_replaced_by_defaults() {
    let temp = tempfile::tempdir().unwrap();
    let file = temp.path().join("settings.json");
    let first = temp.path().join("settings.invalid.json");
    let second = temp.path().join("settings.invalid-2.json");
    for (contents, backup) in [
        ("{ not json", &first),
        (r#"{"customPaths":["relative/path"]}"#, &second),
    ] {
        std::fs::write(&file, contents).unwrap();
        let settings = SettingsStore::open(&file).unwrap();
        assert_eq!(settings.snapshot(), AppSettings::default());
        assert_eq!(settings.rejected_file(), Some(backup.as_path()));
        assert_eq!(std::fs::read_to_string(backup).unwrap(), contents);
        assert!(!file.exists());
        settings.update(|_| {}).unwrap();
        assert!(SettingsStore::open(&file)
            .unwrap()
            .rejected_file()
            .is_none());
    }
}
