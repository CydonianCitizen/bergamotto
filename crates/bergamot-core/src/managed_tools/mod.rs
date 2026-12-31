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
    let binary_in = |version: &str| {
        // Some archives name their top folder after the version.
        let binary_path = asset.binary_path.replace(&asset.version, version);
        executable_at(tool_dir.join(version).join(binary_path))
    };
    // An older version stays usable until the tool is installed again.
    binary_in(&asset.version).or_else(|| {
        let mut versions: Vec<_> = std::fs::read_dir(&tool_dir)
            .ok()?
            .flatten()
            .filter(|entry| entry.file_type().is_ok_and(|kind| kind.is_dir()))
            .filter_map(|entry| entry.file_name().into_string().ok())
            .collect();
        versions.sort_by_cached_key(|version| std::cmp::Reverse(version_numbers(version)));
        versions.iter().find_map(|version| binary_in(version))
    })
}

fn version_numbers(version: &str) -> Vec<u64> {
    version
        .split(|character: char| !character.is_ascii_digit())
        .filter_map(|part| part.parse().ok())
        .collect()
}

#[test]
fn the_newest_complete_version_is_used_when_the_current_one_is_absent() {
    let temp = tempfile::tempdir().unwrap();
    let asset = ManagedToolsManifest::embedded()
        .get_tool_asset("ffmpeg")
        .unwrap();
    let add = |version: &str| {
        let path = asset.binary_path.replace(&asset.version, version);
        let binary = temp.path().join("ffmpeg").join(version).join(path);
        std::fs::create_dir_all(binary.parent().unwrap()).unwrap();
        std::fs::write(&binary, "").unwrap();
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            std::fs::set_permissions(&binary, std::fs::Permissions::from_mode(0o755)).unwrap();
        }
        binary
    };
    let found = || resolve_managed_binary(temp.path(), "ffmpeg");

    assert_eq!(found(), None);
    let oldest = add("6.9");
    assert_eq!(found(), Some(oldest));
    let newer = add("6.10");
    assert_eq!(found().as_ref(), Some(&newer));
    std::fs::create_dir_all(temp.path().join("ffmpeg/6.11/unfinished")).unwrap();
    assert_eq!(found(), Some(newer));
    let current = add(&asset.version);
    assert_eq!(found(), Some(current));
}

/// The layout of the FFmpeg build that Bergamotto first installed on Windows.
#[cfg(all(windows, target_arch = "x86_64"))]
#[test]
fn the_first_ffmpeg_build_is_still_found() {
    let temp = tempfile::tempdir().unwrap();
    let binary = temp
        .path()
        .join("ffmpeg/7.1/ffmpeg-7.1-essentials_build/bin/ffmpeg.exe");
    std::fs::create_dir_all(binary.parent().unwrap()).unwrap();
    std::fs::write(&binary, "").unwrap();
    assert_eq!(resolve_managed_binary(temp.path(), "ffmpeg"), Some(binary));
}
