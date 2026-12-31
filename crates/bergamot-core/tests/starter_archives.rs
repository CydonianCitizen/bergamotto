//! Runs the archive scripts of the starter pack through the dispatcher.

use std::collections::BTreeMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Arc;

use bergamot_core::{
    ActionInvocation, ActionRegistry, ActionResult, CancellationToken, Dispatcher, DragContext,
    ExecutionError, ExecutorConfig, OutputMode, Platform,
};
use tempfile::tempdir;
use tokio::sync::mpsc;

mod support;
use support::save;

const ARCHIVE: &str = "starter.zip-files";
const EXTRACT: &str = "starter.unzip-files";

/// Opens a new actions folder, which receives the starter pack.
fn starters(directory: &Path) -> Arc<ActionRegistry> {
    Arc::new(ActionRegistry::open(directory.join("actions")).unwrap())
}

async fn run(
    registry: &Arc<ActionRegistry>,
    id: &str,
    files: Vec<PathBuf>,
    format: Option<&str>,
) -> Result<ActionResult, ExecutionError> {
    let invocation = ActionInvocation {
        action_id: id.into(),
        context: DragContext {
            platform: Platform::current().unwrap(),
            files,
        },
        format: format.map(str::to_owned),
    };
    // Without a receiver, a long list of files cannot fill the progress channel.
    let (progress, _) = mpsc::channel(1);
    Dispatcher::new(Arc::clone(registry))
        .unwrap()
        .dispatch(&invocation, progress, &CancellationToken::new())
        .await
}

/// Every path below the directory, with the contents of the files.
fn tree(directory: &Path) -> BTreeMap<String, Option<Vec<u8>>> {
    let mut found = BTreeMap::new();
    let mut pending = vec![directory.to_path_buf()];
    while let Some(folder) = pending.pop() {
        for entry in fs::read_dir(folder).unwrap() {
            let path = entry.unwrap().path();
            let name = path.strip_prefix(directory).unwrap().to_str().unwrap();
            let name = name.replace('\\', "/");
            if path.is_dir() {
                found.insert(name, None);
                pending.push(path);
            } else {
                found.insert(name, Some(fs::read(&path).unwrap()));
            }
        }
    }
    found
}

#[tokio::test]
async fn an_archive_holds_overlapping_selections_once_and_never_itself() {
    let temp = tempdir().unwrap();
    let registry = starters(temp.path());
    let folder = temp.path().join("my folder");
    let file = folder.join("tiny.txt");
    let nested = folder.join("sub");
    // Only the staging folder of the running job is left out, not every folder with such a name.
    let similar = folder.join(".bergamot-tmp-mine");
    fs::create_dir_all(&nested).unwrap();
    fs::create_dir(&similar).unwrap();
    fs::write(&file, "tiny").unwrap();
    fs::write(nested.join("data.bin"), [0, 255, 10, 13]).unwrap();
    fs::write(similar.join("note.txt"), "mine").unwrap();
    let expected = tree(&folder);

    for (index, selection) in [
        vec![file.clone(), folder.clone()],
        vec![nested.join("data.bin"), folder.clone()],
        vec![folder.clone(), nested.clone(), file.clone(), folder.clone()],
    ]
    .into_iter()
    .enumerate()
    {
        for (format, extension) in [("ZIP", "zip"), ("TAR.GZ", "tar.gz"), ("TAR.XZ", "tar.xz")] {
            let created = run(&registry, ARCHIVE, selection.clone(), Some(format))
                .await
                .unwrap()
                .output_files;
            let name = format!("result-{index}-{format}");
            let archive = temp.path().join(format!("{name}.{extension}"));
            fs::rename(&created[0], &archive).unwrap();
            assert_eq!(tree(&folder), expected, "{name} changed the originals");

            run(&registry, EXTRACT, vec![archive], None).await.unwrap();
            let extracted = temp.path().join(&name);
            assert_eq!(fs::read_dir(&extracted).unwrap().count(), 1, "{name}");
            assert_eq!(tree(&extracted.join("my folder")), expected, "{name}");
        }
    }
}

#[tokio::test]
async fn extraction_tells_tar_archives_from_single_files_by_name() {
    let temp = tempdir().unwrap();
    let registry = starters(temp.path());
    let work = temp.path().join("work");
    fs::create_dir(&work).unwrap();
    // Zeros at the start pass for an empty TAR. Disk images often start with them.
    let mut image = vec![0; 1024];
    image.extend((0..2_000_000_u32).map(|value| (value % 251) as u8));
    let sources = [
        ("image.raw", image),
        ("empty.raw", Vec::new()),
        ("text.txt", b"hello\r\n".to_vec()),
    ];
    for (name, contents) in &sources {
        fs::write(work.join(name), contents).unwrap();
    }

    let mut fixtures = registry.get_action(EXTRACT).unwrap();
    fixtures.id = "test.fixtures".into();
    fixtures.matching.extensions = vec!["*".into()];
    fixtures.output.mode = OutputMode::None;
    fixtures.executor = ExecutorConfig::Script {
        interpreter: "python3".into(),
        script_body: Some(
            "
import bz2, gzip, lzma, pathlib, sys, tarfile
folder = pathlib.Path(sys.argv[1]).parent
for path in map(pathlib.Path, sys.argv[1:]):
    for suffix, pack in (('.gz', gzip), ('.xz', lzma), ('.bz2', bz2)):
        pathlib.Path(f'{path}{suffix}').write_bytes(pack.compress(path.read_bytes()))
    path.unlink()
for suffix, mode in (('tar', ''), ('tar.gz', 'gz'), ('tgz', 'gz'), ('tar.xz', 'xz'), ('txz', 'xz'),
                     ('tar.bz2', 'bz2'), ('tbz2', 'bz2')):
    with tarfile.open(folder / f'full-{suffix[-3:]}{len(suffix)}.{suffix}', 'w:' + mode) as archive:
        archive.add(__file__, arcname='inside.txt')
tarfile.open(folder / 'none.tar.gz', 'w:gz').close()
(folder / 'wrong.tar.gz').write_bytes(gzip.compress(b'not a tar'))
"
            .into(),
        ),
        script_path: None,
        timeout_seconds: 60,
    };
    save(&registry, &fixtures).unwrap();
    let inputs = sources.iter().map(|(name, _)| work.join(name)).collect();
    run(&registry, "test.fixtures", inputs, None).await.unwrap();

    let wrong = work.join("wrong.tar.gz");
    let error = run(&registry, EXTRACT, vec![wrong.clone()], None)
        .await
        .unwrap_err();
    assert!(error.to_string().contains("Not a valid TAR archive"));
    assert!(wrong.exists());
    assert!(!work.join("wrong").exists());
    fs::remove_file(wrong).unwrap();

    let packed: Vec<_> = fs::read_dir(&work)
        .unwrap()
        .map(|entry| entry.unwrap().path())
        .collect();
    assert_eq!(packed.len(), 3 * sources.len() + 8);
    run(&registry, EXTRACT, packed.clone(), None).await.unwrap();

    assert!(packed.iter().all(|path| path.exists()));
    for (name, contents) in sources {
        // The second and third archive of one file extract into numbered folders.
        for folder in [
            name.to_owned(),
            format!("{name} (1)"),
            format!("{name} (2)"),
        ] {
            let expected = BTreeMap::from([(name.to_owned(), Some(contents.clone()))]);
            assert!(tree(&work.join(&folder)) == expected, "{folder}");
        }
    }
    let folders: Vec<_> = fs::read_dir(&work)
        .unwrap()
        .map(|entry| entry.unwrap().path())
        .filter(|path| path.is_dir())
        .collect();
    assert_eq!(folders.len(), packed.len());
    let full = folders.iter().filter(|path| {
        path.file_name()
            .unwrap()
            .to_str()
            .unwrap()
            .starts_with("full-")
    });
    assert_eq!(full.clone().count(), 7);
    assert!(full
        .clone()
        .all(|path| tree(path).contains_key("inside.txt")));
    assert!(tree(&work.join("none")).is_empty());
}
