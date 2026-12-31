pub mod process;
pub mod webhook;

use thiserror::Error;

/// Maximum stdout bytes retained from one process before the process group is stopped.
pub const MAX_CAPTURED_OUTPUT_BYTES: u64 = 8 * 1024 * 1024;
/// Maximum stderr bytes retained per process for diagnostics. Further bytes are drained.
pub const MAX_STDERR_DIAGNOSTIC_BYTES: usize = 64 * 1024;
/// Maximum webhook response bytes streamed to a staged file.
pub const MAX_WEBHOOK_FILE_BYTES: u64 = 1024 * 1024 * 1024;
/// Maximum text output bytes retained for one dispatched action result.
pub const MAX_AGGREGATE_OUTPUT_BYTES: u64 = 16 * 1024 * 1024;

#[derive(Debug, Error)]
pub enum ExecutionError {
    #[error("I/O error: {0}")]
    Io(#[from] std::io::Error),
    #[error("action was cancelled")]
    Cancelled,
    #[error("action timed out after {0} seconds")]
    TimedOut(u32),
    #[error("invalid execution configuration: {0}")]
    InvalidConfig(String),
    #[error("{}", failure_text(.code, .stderr))]
    ProcessFailed { code: Option<i32>, stderr: String },
    #[error("{stream} exceeded the {limit}-byte output limit")]
    OutputLimit { stream: &'static str, limit: u64 },
    #[error("webhook request failed: {0}")]
    Webhook(String),
    #[error("credential could not be retrieved: {0}")]
    Secret(String),
    #[error("action {0:?} was not found")]
    ActionNotFound(String),
    #[error("action {0:?} is unavailable for the selected files or platform")]
    ActionUnavailable(String),
}

/// What the program wrote about its failure, or its exit code when it wrote nothing.
fn failure_text(code: &Option<i32>, stderr: &str) -> String {
    match (stderr.trim(), code) {
        ("", Some(code)) => format!("The program failed without an explanation (exit code {code})"),
        ("", None) => "The program was stopped before it finished".to_owned(),
        (text, _) => text.to_owned(),
    }
}

#[derive(Debug)]
pub struct ExecutionOutput {
    pub stdout: Vec<u8>,
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_failed_program_is_described_in_its_own_words() {
        let text = |code, stderr: &str| {
            let stderr = stderr.to_owned();
            ExecutionError::ProcessFailed { code, stderr }.to_string()
        };
        assert_eq!(text(Some(1), "\r\nNo space left\r\n"), "No space left");
        assert_eq!(text(None, "first\nsecond\n"), "first\nsecond");
        assert!(text(Some(17), " \n").contains("exit code 17"));
        assert!(text(None, "").contains("stopped before it finished"));
    }
}
