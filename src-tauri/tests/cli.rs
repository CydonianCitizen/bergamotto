#[cfg(unix)]
#[test]
fn invalid_utf8_path_exits_with_an_explanation() {
    use std::{ffi::OsStr, os::unix::ffi::OsStrExt, process::Command};

    let output = Command::new(env!("CARGO_BIN_EXE_bergamot"))
        .arg("--radial-here")
        .arg(OsStr::from_bytes(b"sample-\xff.txt"))
        .output()
        .unwrap();

    assert_eq!(output.status.code(), Some(2));
    assert!(String::from_utf8_lossy(&output.stderr).contains("not valid UTF-8"));
}

// Linux filesystems can store this directory name. APFS rejects it before CLI startup.
#[cfg(target_os = "linux")]
#[test]
fn relative_path_in_non_utf8_directory_exits_with_an_explanation() {
    use std::{ffi::OsStr, os::unix::ffi::OsStrExt, process::Command};

    let temp = tempfile::tempdir().unwrap();
    let directory = temp.path().join(OsStr::from_bytes(b"directory-\xff"));
    std::fs::create_dir(&directory).unwrap();
    let output = Command::new(env!("CARGO_BIN_EXE_bergamot"))
        .current_dir(directory)
        .args(["--radial-here", "sample.txt"])
        .output()
        .unwrap();

    assert_eq!(output.status.code(), Some(2));
    assert!(String::from_utf8_lossy(&output.stderr).contains("not valid UTF-8"));
}
