use bergamot_core::{ActionDescriptor, ActionRegistry, RegistryError};

/// Creates the action, or replaces the saved action with the same ID.
pub fn save(registry: &ActionRegistry, action: &ActionDescriptor) -> Result<(), RegistryError> {
    match registry.get_action(&action.id) {
        Some(saved) => registry.save_action_if_unchanged(action, &saved),
        None => registry
            .import_action(&serde_json::to_string(action)?)
            .map(|_| ()),
    }
}
