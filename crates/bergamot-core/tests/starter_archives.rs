//! Runs the archive scripts of the starter pack through the dispatcher.

use std::collections::BTreeMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Arc;

use bergamot_core::{
    ActionInvocation, ActionRegistry, ActionResult, CancellationToken, Cardinality, Dispatcher,
    DragContext, ExecutionError, ExecutorConfig, OutputMode, Platform,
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

/// Runs a script that prepares files for a test. It receives the input paths as arguments.
async fn python(registry: &Arc<ActionRegistry>, script: &str, files: Vec<PathBuf>) {
    let mut action = registry.get_action(EXTRACT).unwrap();
    action.id = "test.fixtures".into();
    action.matching.extensions = vec!["*".into()];
    action.matching.cardinality = Cardinality::Batch;
    action.output.mode = OutputMode::None;
    action.executor = ExecutorConfig::Script {
        interpreter: "python3".into(),
        script_body: Some(script.into()),
        script_path: None,
        timeout_seconds: 60,
    };
    save(registry, &action).unwrap();
    run(registry, &action.id, files, None).await.unwrap();
}

/// Checks that a script explained its failure in one sentence, without a Python traceback.
fn assert_explained(result: Result<ActionResult, ExecutionError>, expected: &str) {
    match result {
        Err(error @ ExecutionError::ProcessFailed { .. }) => {
            let message = error.to_string();
            assert_eq!(message.lines().count(), 1, "{message}");
            assert!(
                message.contains(expected),
                "`{expected}` is not in: {message}"
            );
        }
        other => panic!("expected a failed script, got {other:?}"),
    }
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

    let inputs = sources.iter().map(|(name, _)| work.join(name)).collect();
    python(
        &registry,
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
",
        inputs,
    )
    .await;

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

#[tokio::test]
async fn every_archive_format_keeps_names_folders_and_contents() {
    let temp = tempdir().unwrap();
    let registry = starters(temp.path());
    let source = temp.path().join("source");
    let folder = source.join("città 日本");
    let deep = folder.join("a b/c");
    fs::create_dir_all(&deep).unwrap();
    fs::create_dir(folder.join("empty")).unwrap();
    fs::write(deep.join("naïve file.bin"), (0..=255).collect::<Vec<u8>>()).unwrap();
    fs::write(folder.join("nothing"), "").unwrap();
    fs::write(source.join("one.txt"), "one").unwrap();
    fs::create_dir(source.join("other")).unwrap();
    fs::write(source.join("other/one.txt"), "another one").unwrap();
    let selection = vec![
        source.join("one.txt"),
        folder.clone(),
        source.join("other/one.txt"),
    ];
    let mut expected: BTreeMap<_, _> = tree(&folder)
        .into_iter()
        .map(|(name, contents)| (format!("città 日本/{name}"), contents))
        .collect();
    expected.insert("città 日本".into(), None);
    expected.insert("one.txt".into(), Some(b"one".to_vec()));
    expected.insert("one (1).txt".into(), Some(b"another one".to_vec()));

    // A fixed file type works as well as a format chosen on the wheel.
    let mut action = registry.get_action(ARCHIVE).unwrap();
    action.output.formats.clear();
    for extension in [
        "zip", "tar", "tar.gz", "tgz", "tar.xz", "txz", "tar.bz2", "tbz2",
    ] {
        action.output.extension = Some(extension.into());
        save(&registry, &action).unwrap();
        let archive = run(&registry, ARCHIVE, selection.clone(), None)
            .await
            .unwrap()
            .output_files
            .remove(0);
        assert_eq!(
            archive.file_name().unwrap().to_str().unwrap(),
            format!("one-archive.{extension}")
        );
        // The existing folder stays, and the new one gets a number.
        let taken = source.join("one-archive");
        fs::create_dir(&taken).unwrap();
        run(&registry, EXTRACT, vec![archive.clone()], None)
            .await
            .unwrap();
        assert!(tree(&taken).is_empty());
        let extracted = source.join("one-archive (1)");
        assert_eq!(tree(&extracted), expected, "{extension}");
        fs::remove_dir(taken).unwrap();
        fs::remove_dir_all(extracted).unwrap();
        fs::remove_file(archive).unwrap();
    }
}

#[test]
fn archive_formats_are_checked_before_saving_or_importing_copies() {
    let temp = tempdir().unwrap();
    let registry = starters(temp.path());
    let mut copy = registry.get_action(ARCHIVE).unwrap();
    copy.id = "user.archive".into();
    registry.create_action(&copy).unwrap();
    let original = copy.clone();
    copy.output.formats[1].extension = "txt".into();
    let reject = |action: &bergamot_core::ActionDescriptor| {
        assert!(save(&registry, action).is_err());
        let pack = serde_json::to_string(&[action]).unwrap();
        assert!(registry.preview_pack(&pack).is_err());
        assert_eq!(registry.get_action(&action.id).unwrap(), original);
    };
    reject(&copy);
    copy.output.formats.clear();
    reject(&copy);
    copy.output.extension = Some("txt".into());
    reject(&copy);
    copy.output.extension = Some("zip".into());
    copy.output.mode = OutputMode::None;
    reject(&copy);
    if let ExecutorConfig::Script { script_body, .. } = &mut copy.executor {
        *script_body = Some("print('custom')".into());
    }
    save(&registry, &copy).unwrap();
}

#[tokio::test]
async fn extraction_never_publishes_a_folder_with_missing_files() {
    let temp = tempdir().unwrap();
    let registry = starters(temp.path());
    let work = temp.path().join("work");
    fs::create_dir(&work).unwrap();
    let script = "
import gzip, io, os, pathlib, sys, tarfile, warnings, zipfile
warnings.simplefilter('ignore')
folder = pathlib.Path(sys.argv[1])
def pack(name, entries):
    with zipfile.ZipFile(folder / f'{name}.zip', 'w') as archive:
        for entry, text in entries:
            archive.writestr(entry, text)
    with tarfile.open(folder / f'{name}-tar.tar.gz', 'w:gz') as archive:
        for entry, text in entries:
            info = tarfile.TarInfo(entry)
            info.size = len(text)
            archive.addfile(info, io.BytesIO(text.encode()))
pack('same', [('sub/letter.txt', 'First'), ('sub/letter.txt', 'Second')])
for extension, mode in [('tar', 'w'), ('tar.xz', 'w:xz'), ('tar.bz2', 'w:bz2'),
                        ('tgz', 'w:gz'), ('txz', 'w:xz'), ('tbz2', 'w:bz2')]:
    with tarfile.open(folder / f'same.{extension}', mode) as archive:
        for entry in ['letter.txt', './letter.txt']:
            info = tarfile.TarInfo(entry)
            info.size = 1
            archive.addfile(info, io.BytesIO(b'x'))
pack('same-città', [('letter.txt', 'First'), ('letter.txt', 'Second')])
pack('case', [('README', 'First'), ('readme', 'Second')])
pack('folder', [('thing', 'First'), ('thing/inside', 'Second')])
noise = os.urandom(100000)
with zipfile.ZipFile(folder / 'cut.zip', 'w') as archive:
    archive.writestr('noise', noise)
with tarfile.open(folder / 'cut-tar.tar.gz', 'w:gz') as archive:
    info = tarfile.TarInfo('noise')
    info.size = len(noise)
    archive.addfile(info, io.BytesIO(noise))
(folder / 'cut-file.gz').write_bytes(gzip.compress(noise))
for path in folder.glob('cut*'):
    path.write_bytes(path.read_bytes()[:50000])
(folder / 'text.zip').write_text('not an archive')
(folder / 'text.tar').write_text('not an archive')
(folder / 'text.xz').write_text('not an archive')
";
    python(&registry, script, vec![work.clone()]).await;
    let before = tree(&work);
    let ignores_case = work.join("SAME.ZIP").exists();

    for name in [
        "same.zip",
        "same-città.zip",
        "same-tar.tar.gz",
        "same.tar",
        "same.tar.xz",
        "same.tar.bz2",
        "same.tgz",
        "same.txz",
        "same.tbz2",
        "case.zip",
        "case-tar.tar.gz",
        "folder.zip",
        "folder-tar.tar.gz",
        "cut.zip",
        "cut-tar.tar.gz",
        "cut-file.gz",
        "text.zip",
        "text.tar",
        "text.xz",
    ] {
        let result = run(&registry, EXTRACT, vec![work.join(name)], None).await;
        if name.starts_with("case") && !ignores_case {
            result.unwrap();
            let folder = work.join(name.split('.').next().unwrap());
            assert_eq!(tree(&folder).len(), 2, "{name}");
            fs::remove_dir_all(folder).unwrap();
        } else {
            let expected = match name {
                "text.tar" => "Not a valid TAR archive: text.tar".into(),
                "cut-file.gz" | "cut-tar.tar.gz" => {
                    format!("Could not extract {name}: the file is incomplete")
                }
                _ if name.starts_with("same") || name.starts_with("case") => {
                    format!("some files in {name} would replace each other")
                }
                _ => format!("Could not extract {name}: "),
            };
            assert_explained(result, &expected);
        }
        assert_eq!(
            tree(&work).keys().collect::<Vec<_>>(),
            before.keys().collect::<Vec<_>>()
        );
    }
}

#[tokio::test]
async fn an_archive_that_cannot_be_created_explains_why() {
    let temp = tempdir().unwrap();
    let registry = starters(temp.path());
    let work = temp.path().join("work");
    fs::create_dir(&work).unwrap();
    fs::write(work.join("one.txt"), "one").unwrap();
    let before = tree(&work);

    for format in ["ZIP", "TAR.GZ"] {
        let files = vec![work.join("one.txt"), work.join("più.txt")];
        let result = run(&registry, ARCHIVE, files, Some(format)).await;
        assert_explained(result, "Expected a file or folder: ");
        assert_eq!(tree(&work), before);
    }
}
