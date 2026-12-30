pub mod download;
pub mod extractor;
pub mod installer;
pub mod manifest;
pub mod verifier;

use std::path::{Path, PathBuf};

use crate::executors::process::executable_at;

pub use download::{download_file, is_allowed_host, DownloadError, ALLOWED_HOSTS};
pub use extractor::{extract_archive, ExtractionError};
pub use installer::{
    default_managed_tools_dir, install_tool, uninstall_tool, InstallError, InstallOutcome,
};
pub use manifest::{
    ArchiveFormat, LicenseInfo, ManagedToolsManifest, ManifestError, PlatformAsset, ToolDefinition,
    VerificationConfig,
};
pub use verifier::{verify_tool, VerificationError, VerifiedToolMetadata};

pub fn canonical_tool_id(program: &str) -> &str {
    match program {
        "python" => "python3",
        "convert" => "magick",
        other => other,
    }
}

#[test]
fn dependency_aliases_match_managed_tool_ids() {
    let manifest = ManagedToolsManifest::embedded();
    for (alias, id) in [("python", "python3"), ("convert", "magick")] {
        assert_eq!(canonical_tool_id(alias), id);
        assert!(manifest.tools.contains_key(id));
    }
    assert_eq!(canonical_tool_id("custom"), "custom");
}

pub fn resolve_managed_binary(tools_base_dir: &Path, program: &str) -> Option<PathBuf> {
    let tool = canonical_tool_id(program);
    let asset = ManagedToolsManifest::embedded().get_tool_asset(tool)?;
    let tool_dir = tools_base_dir.join(tool);
    let binary_in = |version_dir: PathBuf| executable_at(version_dir.join(&asset.binary_path));
    // An older version stays usable until the tool is installed again.
    binary_in(tool_dir.join(&asset.version)).or_else(|| {
        std::fs::read_dir(&tool_dir)
            .ok()?
            .flatten()
            .filter(|entry| entry.file_type().is_ok_and(|kind| kind.is_dir()))
            .find_map(|entry| binary_in(entry.path()))
    })
}
