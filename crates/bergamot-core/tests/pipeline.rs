use std::fs;

use bergamot_core::descriptor::{
    ActionDescriptor, ActionInvocation, Cardinality, DragContext, ExecutorConfig, MatchingRule,
    OutputConfig, OutputMode, Platform,
};
use bergamot_core::{ActionRegistry, CancellationToken, Dispatcher, ExecutionError};
use tempfile::tempdir;
use tokio::sync::mpsc;

mod support;
use support::save;

fn test_platform() -> Platform {
    Platform::current().unwrap()
}

#[tokio::test]
async fn pipeline_chains_staged_output_files_and_detects_cycles() {
    let temp = tempdir().unwrap();
    let actions_dir = temp.path().join("actions");
    let registry = std::sync::Arc::new(ActionRegistry::open(&actions_dir).unwrap());
    let platform = test_platform();

    let step_one = ActionDescriptor {
        schema_version: 1,
        id: "test.step-one".into(),
        label: "Step One".into(),
        description: None,
        icon: None,
        sort_order: None,
        accent_color: None,
        enabled: true,
        platforms: vec![platform],
        matching: MatchingRule {
            extensions: vec!["txt".into()],
            cardinality: Cardinality::Each,
        },
        executor: ExecutorConfig::Script {
            interpreter: "python3".into(),
            script_body: Some(
                "import sys, os\nwith open(sys.argv[1]) as f: data = f.read()\nwith open(os.environ['BERGAMOT_OUTPUT'], 'w') as out: out.write(data + ':step1')\n".into(),
            ),
            script_path: None,
            timeout_seconds: 30,
        },
        output: OutputConfig {
            mode: OutputMode::File,
            extension: Some("txt".into()),
            suffix: Some("-s1".into()),
            overwrite_original: false,
            formats: Vec::new(),
        },
    };

    let step_two = ActionDescriptor {
        schema_version: 1,
        id: "test.step-two".into(),
        label: "Step Two".into(),
        description: None,
        icon: None,
        sort_order: None,
        accent_color: None,
        enabled: true,
        platforms: vec![platform],
        matching: MatchingRule {
            extensions: vec!["txt".into()],
            cardinality: Cardinality::Each,
        },
        executor: ExecutorConfig::Script {
            interpreter: "python3".into(),
            script_body: Some(
                "import sys\nwith open(sys.argv[1]) as f: print(f.read() + ':step2', end='')\n"
                    .into(),
            ),
            script_path: None,
            timeout_seconds: 30,
        },
        output: OutputConfig {
            mode: OutputMode::Stdout,
            extension: None,
            suffix: None,
            overwrite_original: false,
            formats: Vec::new(),
        },
    };

    let pipeline = ActionDescriptor {
        schema_version: 1,
        id: "test.chain".into(),
        label: "Chain".into(),
        description: None,
        icon: None,
        sort_order: None,
        accent_color: None,
        enabled: true,
        platforms: vec![platform],
        matching: MatchingRule {
            extensions: vec!["txt".into()],
            cardinality: Cardinality::Each,
        },
        executor: ExecutorConfig::Pipeline {
            steps: vec!["test.step-one".into(), "test.step-two".into()],
            timeout_seconds: 30,
        },
        output: OutputConfig {
            mode: OutputMode::Stdout,
            extension: None,
            suffix: None,
            overwrite_original: false,
            formats: Vec::new(),
        },
    };

    let cyclic = ActionDescriptor {
        schema_version: 1,
        id: "test.cycle".into(),
        label: "Cycle".into(),
        description: None,
        icon: None,
        sort_order: None,
        accent_color: None,
        enabled: true,
        platforms: vec![platform],
        matching: MatchingRule {
            extensions: vec!["txt".into()],
            cardinality: Cardinality::Each,
        },
        executor: ExecutorConfig::Pipeline {
            steps: vec!["test.cycle".into()],
            timeout_seconds: 30,
        },
        output: OutputConfig {
            mode: OutputMode::None,
            extension: None,
            suffix: None,
            overwrite_original: false,
            formats: Vec::new(),
        },
    };

    for action in [&step_one, &step_two, &pipeline, &cyclic] {
        let parsed =
            ActionRegistry::parse_manifest(&serde_json::to_string(action).unwrap()).unwrap();
        assert_eq!(parsed.id, action.id);
        save(&registry, action).unwrap();
    }

    let dispatcher = Dispatcher::new(registry).unwrap();

    let input = temp.path().join("input.txt");
    fs::write(&input, "hello").unwrap();

    let (tx, mut rx) = mpsc::channel(8);
    let result = dispatcher
        .dispatch(
            &ActionInvocation {
                action_id: "test.chain".into(),
                context: DragContext {
                    platform,
                    files: vec![input.clone()],
                },
                format: None,
            },
            tx,
            &CancellationToken::new(),
        )
        .await
        .unwrap();

    while rx.try_recv().is_ok() {}
    assert_eq!(String::from_utf8_lossy(&result.stdout), "hello:step1:step2");
    assert_eq!(result.output_files.len(), 1);
    assert_eq!(
        fs::read_to_string(&result.output_files[0]).unwrap(),
        "hello:step1"
    );

    let (tx2, _rx2) = mpsc::channel(8);
    let cycle_err = dispatcher
        .dispatch(
            &ActionInvocation {
                action_id: "test.cycle".into(),
                context: DragContext {
                    platform,
                    files: vec![input],
                },
                format: None,
            },
            tx2,
            &CancellationToken::new(),
        )
        .await
        .unwrap_err();
    assert!(matches!(cycle_err, ExecutionError::InvalidConfig(_)));
}

#[tokio::test]
async fn pipeline_requires_requested_file_and_counts_final_clipboard_bytes() {
    let temp = tempdir().unwrap();
    let registry = std::sync::Arc::new(ActionRegistry::open(temp.path()).unwrap());
    let mut step =
        ActionRegistry::parse_manifest(include_str!("../../../shared/fixtures/valid-process.json"))
            .unwrap();
    step.platforms = vec![test_platform()];
    step.matching.cardinality = Cardinality::Each;
    step.output.mode = OutputMode::Clipboard;
    step.executor = ExecutorConfig::Script {
        interpreter: "python3".into(),
        script_body: Some("import sys\nsys.stdout.buffer.write(b'x'*6000000)".into()),
        script_path: None,
        timeout_seconds: 30,
    };
    save(&registry, &step).unwrap();
    let mut pipe = step.clone();
    pipe.id = "test.pipeline".into();
    pipe.executor = ExecutorConfig::Pipeline {
        steps: vec![step.id.clone()],
        timeout_seconds: 30,
    };
    let dispatcher = Dispatcher::new(registry.clone()).unwrap();
    let input = temp.path().join("input.txt");
    fs::write(&input, "hello").unwrap();
    let mut invocation = ActionInvocation {
        action_id: pipe.id.clone(),
        context: DragContext {
            platform: test_platform(),
            files: vec![input.clone(); 3],
        },
        format: None,
    };
    let cancel = CancellationToken::new();
    pipe.output.mode = OutputMode::Stdout;
    save(&registry, &pipe).unwrap();
    let output = dispatcher
        .dispatch(&invocation, mpsc::channel(8).0, &cancel)
        .await;
    assert!(
        matches!(output, Err(ExecutionError::OutputLimit { .. })),
        "expected aggregate limit"
    );
    pipe.output.mode = OutputMode::File;
    save(&registry, &pipe).unwrap();
    invocation.context.files = vec![input];
    let output = dispatcher
        .dispatch(&invocation, mpsc::channel(8).0, &cancel)
        .await;
    assert!(
        matches!(output, Err(ExecutionError::InvalidConfig(msg)) if msg.contains("no step produced"))
    );

    // Replacement characters take three bytes for every invalid byte.
    if let ExecutorConfig::Script { script_body, .. } = &mut step.executor {
        *script_body = Some("import sys\nsys.stdout.buffer.write(bytes([255])*6000000)".into());
    }
    save(&registry, &step).unwrap();
    invocation.action_id = step.id;
    let output = dispatcher
        .dispatch(&invocation, mpsc::channel(8).0, &cancel)
        .await;
    assert!(matches!(output, Err(ExecutionError::OutputLimit { .. })));
}

#[tokio::test]
async fn an_invalid_pipeline_stops_before_its_first_step_changes_a_file() {
    let temp = tempdir().unwrap();
    let registry = std::sync::Arc::new(ActionRegistry::open(temp.path().join("actions")).unwrap());
    let template =
        ActionRegistry::parse_manifest(include_str!("../../../shared/fixtures/valid-process.json"))
            .unwrap();
    let add = |id: &str, executor: ExecutorConfig, change: &dyn Fn(&mut ActionDescriptor)| {
        let mut action = template.clone();
        action.id = id.into();
        action.executor = executor;
        change(&mut action);
        save(&registry, &action).unwrap();
    };
    let script = |body: &str| ExecutorConfig::Script {
        interpreter: "python3".into(),
        script_body: Some(body.into()),
        script_path: None,
        timeout_seconds: 30,
    };
    let process = |program: &str, argument: &str| ExecutorConfig::Process {
        program: program.into(),
        args: vec![argument.into()],
        working_directory: None,
        env: Default::default(),
        timeout_seconds: 30,
    };
    let chain = |steps: &[&str]| ExecutorConfig::Pipeline {
        steps: steps.iter().map(|step| step.to_string()).collect(),
        timeout_seconds: 30,
    };
    let replace_original = |action: &mut ActionDescriptor| {
        action.output.mode = OutputMode::File;
        action.output.overwrite_original = true;
    };
    let other_platform = [Platform::Linux, Platform::Windows]
        .into_iter()
        .find(|platform| *platform != test_platform())
        .unwrap();

    add(
        "test.edit",
        script("import os\nopen(os.environ['BERGAMOT_OUTPUT'], 'w').write('modified')"),
        &replace_original,
    );
    add("test.disabled", script("pass"), &|action| {
        action.enabled = false
    });
    add("test.foreign", script("pass"), &|action| {
        action.platforms = vec![other_platform]
    });
    add("test.no-program", process("no-such-program", ""), &|_| {});
    // The registry refuses to save this one, but a file edited by hand can still hold it.
    let mut no_format = template.clone();
    no_format.id = "test.no-format".into();
    no_format.executor = process("python3", "${format_args}");
    let manifest = serde_json::to_string(&no_format).unwrap();
    fs::write(temp.path().join("actions/no-format.json"), manifest).unwrap();
    let missing_script = ExecutorConfig::Script {
        interpreter: "python3".into(),
        script_body: None,
        script_path: Some(temp.path().join("missing.py")),
        timeout_seconds: 30,
    };
    add("test.no-script", missing_script, &|_| {});
    add("test.cycle", chain(&["test.edit", "test.chain"]), &|_| {});
    // `test.nested-N` holds N pipelines, so the chain around `test.nested-16` is one too many.
    add("test.nested-1", chain(&["test.edit"]), &|_| {});
    for depth in 2..=16 {
        let inner = format!("test.nested-{}", depth - 1);
        let id = format!("test.nested-{depth}");
        add(&id, chain(&["test.edit", &inner]), &|_| {});
    }

    let input = temp.path().join("input.txt");
    let dispatcher = Dispatcher::new(registry.clone()).unwrap();
    let invocation = ActionInvocation {
        action_id: "test.chain".into(),
        context: DragContext {
            platform: test_platform(),
            files: vec![input.clone()],
        },
        format: None,
    };
    for (last, expected) in [
        ("test.absent", Some("not found")),
        ("test.disabled", Some("unavailable")),
        ("test.foreign", Some("unavailable")),
        ("test.no-program", Some("no-such-program")),
        ("test.no-format", Some("format_args")),
        ("test.no-script", Some("missing.py")),
        ("test.cycle", Some("cyclic")),
        ("test.nested-16", Some("nesting depth")),
        ("test.nested-15", None),
    ] {
        fs::write(&input, "original").unwrap();
        add("test.chain", chain(&["test.edit", last]), &|_| {});
        let result = dispatcher
            .dispatch(&invocation, mpsc::channel(8).0, &CancellationToken::new())
            .await;
        let contents = fs::read_to_string(&input).unwrap();
        match expected {
            Some(message) => {
                let error = result.unwrap_err().to_string();
                assert!(error.contains(message), "{last}: {error}");
                assert_eq!(contents, "original", "{last}");
            }
            None => {
                result.unwrap();
                assert_eq!(contents, "modified", "{last}");
            }
        }
    }
}

#[tokio::test]
async fn a_reload_does_not_change_a_running_pipeline() {
    let temp = tempdir().unwrap();
    let actions_dir = temp.path().join("actions");
    let registry = std::sync::Arc::new(ActionRegistry::open(&actions_dir).unwrap());
    let mut action =
        ActionRegistry::parse_manifest(include_str!("../../../shared/fixtures/valid-process.json"))
            .unwrap();
    let mut add = |id: &str, executor: ExecutorConfig| {
        action.id = id.into();
        action.executor = executor;
        save(&registry, &action).unwrap();
    };
    let script = |body: String| ExecutorConfig::Script {
        interpreter: "python3".into(),
        script_body: Some(body),
        script_path: None,
        timeout_seconds: 30,
    };
    add("test.last", script("print('done', end='')".into()));
    // Deletes every manifest, then waits until the registry has noticed.
    let folder = serde_json::to_string(&actions_dir).unwrap();
    add(
        "test.first",
        script(format!(
            "import pathlib, time\nfor path in pathlib.Path({folder}).glob('*.json'): path.unlink()\ntime.sleep(1)"
        )),
    );
    add(
        "test.chain",
        ExecutorConfig::Pipeline {
            steps: vec!["test.first".into(), "test.last".into()],
            timeout_seconds: 30,
        },
    );
    let input = temp.path().join("input.txt");
    fs::write(&input, "hello").unwrap();
    let invocation = ActionInvocation {
        action_id: "test.chain".into(),
        context: DragContext {
            platform: test_platform(),
            files: vec![input],
        },
        format: None,
    };
    let result = Dispatcher::new(registry.clone())
        .unwrap()
        .dispatch(&invocation, mpsc::channel(8).0, &CancellationToken::new())
        .await
        .unwrap();
    assert!(registry.list_actions().is_empty());
    assert_eq!(result.stdout, b"done");
}
