use bergamot_core::{ActionDescriptor, ActionRegistry, PackCollision, RegistryError};
use tempfile::tempdir;

mod support;
use support::save;

const ACTION: &str = include_str!("../../../shared/fixtures/valid-process.json");

fn import(
    registry: &ActionRegistry,
    document: &str,
    collision: PackCollision,
) -> Result<Vec<ActionDescriptor>, RegistryError> {
    let preview = registry.preview_pack(document)?;
    registry.import_pack(document, collision, &preview.revision)
}

#[test]
fn export_round_trips_single_and_enabled_actions() {
    let temp = tempdir().unwrap();
    let registry = ActionRegistry::open(temp.path().join("source")).unwrap();
    let action = registry.import_action(ACTION).unwrap();
    let single = registry.export_pack(Some(&action.id)).unwrap();
    let destination = ActionRegistry::open(temp.path().join("destination")).unwrap();
    let imported = import(&destination, &single, PackCollision::Reject).unwrap();
    assert_eq!(imported[0].id, action.id);
    let enabled: Vec<ActionDescriptor> =
        serde_json::from_str(&registry.export_pack(None).unwrap()).unwrap();
    assert!(enabled.iter().any(|entry| entry.id == action.id));
    assert!(enabled.iter().all(|entry| entry.enabled));
}

#[test]
fn invalid_or_repeated_entries_leave_registry_untouched() {
    let temp = tempdir().unwrap();
    let registry = ActionRegistry::open(temp.path()).unwrap();
    let action = ActionRegistry::parse_manifest(ACTION).unwrap();
    for pack in [
        format!("[{ACTION}, {{\"id\": \"bad\"}}]"),
        format!("[{ACTION}, {ACTION}]"),
    ] {
        assert!(import(&registry, &pack, PackCollision::Overwrite).is_err());
        assert!(registry.get_action(&action.id).is_none());
    }
    assert!(import(&registry, "[]", PackCollision::Reject).is_err());
}

#[test]
fn collision_preview_duplicate_and_overwrite_preserve_intended_manifests() {
    let temp = tempdir().unwrap();
    let registry = ActionRegistry::open(temp.path()).unwrap();
    let original = registry.import_action(ACTION).unwrap();
    let mut replacement = original.clone();
    replacement.label = "Replacement".into();
    let document = serde_json::to_string(&replacement).unwrap();
    let preview = registry.preview_pack(&document).unwrap();
    assert_eq!(preview.collisions, std::slice::from_ref(&original.id));
    assert_eq!(preview.count, 1);
    assert!(matches!(
        import(&registry, &document, PackCollision::Reject),
        Err(RegistryError::AlreadyExists(_))
    ));
    let duplicates = import(&registry, &document, PackCollision::Duplicate).unwrap();
    assert_ne!(duplicates[0].id, original.id);
    assert_eq!(duplicates[0].label, replacement.label);
    assert_eq!(
        registry.get_action(&original.id).unwrap().label,
        original.label
    );
    import(&registry, &document, PackCollision::Overwrite).unwrap();
    assert_eq!(
        registry.get_action(&original.id).unwrap().label,
        replacement.label
    );
}

#[test]
fn filesystem_conflict_prevents_partial_import() {
    let temp = tempdir().unwrap();
    let registry = ActionRegistry::open(temp.path()).unwrap();
    let action = ActionRegistry::parse_manifest(ACTION).unwrap();
    let mut blocked = action.clone();
    blocked.id = "blocked".into();
    std::fs::create_dir(temp.path().join("action-blocked.json")).unwrap();
    let document = serde_json::to_string(&[&action, &blocked]).unwrap();
    assert!(import(&registry, &document, PackCollision::Reject).is_err());
    assert!(registry.get_action(&action.id).is_none());
    assert!(!temp
        .path()
        .join(format!("action-{}.json", action.id))
        .exists());
}

#[test]
fn keep_both_remaps_internal_steps_even_if_pipeline_comes_first() {
    use bergamot_core::ExecutorConfig;
    let temp = tempdir().unwrap();
    let registry = ActionRegistry::open(temp.path()).unwrap();
    let step = registry.import_action(ACTION).unwrap();
    let mut pipe = step.clone();
    pipe.id = "test.chain".into();
    pipe.executor = ExecutorConfig::Pipeline {
        steps: vec![step.id.clone(), "external".into(), step.id.clone()],
        timeout_seconds: 10,
    };
    let document = serde_json::to_string(&[&pipe, &step]).unwrap();
    let preview = registry.preview_pack(&document).unwrap();
    let result = registry
        .import_pack(&document, PackCollision::Duplicate, &preview.revision)
        .unwrap();
    assert_ne!(result[1].id, step.id);
    let ExecutorConfig::Pipeline { steps, .. } = registry.get_action(&pipe.id).unwrap().executor
    else {
        panic!()
    };
    assert_eq!(
        steps,
        [result[1].id.as_str(), "external", result[1].id.as_str()]
    );
}

#[test]
fn overwrite_rejects_new_and_changed_conflicts_since_preview() {
    let temp = tempdir().unwrap();
    let registry = ActionRegistry::open(temp.path()).unwrap();
    let mut first = registry.import_action(ACTION).unwrap();
    let mut second = first.clone();
    second.id = "second".into();
    let doc = serde_json::to_string(&[&first, &second]).unwrap();
    let preview = registry.preview_pack(&doc).unwrap();
    second.label = "new local action".into();
    save(&registry, &second).unwrap();
    assert!(matches!(
        registry.import_pack(&doc, PackCollision::Overwrite, &preview.revision),
        Err(RegistryError::StalePreview)
    ));
    let preview = registry.preview_pack(&doc).unwrap();
    first.label = "edited".into();
    save(&registry, &first).unwrap();
    assert!(matches!(
        registry.import_pack(&doc, PackCollision::Overwrite, &preview.revision),
        Err(RegistryError::StalePreview)
    ));
    assert_eq!(registry.get_action(&first.id), Some(first));
    assert_eq!(registry.get_action(&second.id), Some(second));
}
