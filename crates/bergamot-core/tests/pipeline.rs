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
