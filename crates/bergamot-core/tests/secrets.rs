use bergamot_core::{KeyringSecretStore, SecretError};

#[test]
fn invalid_credentials_never_reach_the_keyring() {
    assert!(matches!(
        KeyringSecretStore.set_secret("  ", "token"),
        Err(SecretError::InvalidKey)
    ));
    assert!(matches!(
        KeyringSecretStore.set_secret("webhook", ""),
        Err(SecretError::EmptySecret)
    ));
}
