import { listen } from '@tauri-apps/api/event';
import { open } from '@tauri-apps/plugin-dialog';
import { CheckCircle2, Clock, Download, FileCode, FolderOpen, LoaderCircle, Play, XCircle } from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';
import { errorText, ipc } from '../../ipc';
import type { ActionDescriptor, JobSnapshot, ToolStatus } from '../../types/actions';
import ToolConsentDialog from '../ToolConsentDialog';

export function TestSandbox({
  action,
  toolStatus,
  isDirty = false,
  isNew = false,
  canSave = false,
  onSave,
  onDependenciesRefresh,
}: {
  action: ActionDescriptor;
  toolStatus?: ToolStatus;
  isDirty?: boolean;
  isNew?: boolean;
  canSave?: boolean;
  onSave?: () => Promise<boolean>;
  onDependenciesRefresh?: () => void;
}) {
  const sampleInputId = useId();
  const [samplePath, setSamplePath] = useState('');
  const [running, setRunning] = useState(false);
  const [duration, setDuration] = useState<number | null>(null);
  const [consentTool, setConsentTool] = useState<string | null>(null);
  const [result, setResult] = useState<{
    status: 'succeeded' | 'failed' | 'cancelled';
    message: string;
  } | null>(null);
  const activeJobId = useRef<string | null>(null);
  const startTime = useRef<number>(0);

  const toolFound = toolStatus?.source !== 'missing';

  async function chooseFile() {
    try {
      const selected = await open({
        multiple: false,
        directory: false,
        title: 'Choose original file for action test',
      });
      if (typeof selected === 'string') {
        setSamplePath(selected);
      }
    } catch (e) {
      console.error(e);
    }
  }

  const needsSave = isNew || isDirty;

  function settle(snapshot: JobSnapshot) {
    const job = snapshot.jobs.find(j => j.jobId === activeJobId.current);
    if (job && (job.status === 'succeeded' || job.status === 'failed' || job.status === 'cancelled')) {
      setRunning(false);
      setDuration(Math.round(performance.now() - startTime.current));
      setResult({
        status: job.status,
        message: job.message || `Action ${job.status}`,
      });
      activeJobId.current = null;
    }
  }

  async function runTest(skipDirtyCheck = false) {
    if (running || !action.id || (!skipDirtyCheck && needsSave)) return;
    setRunning(true);
    setResult(null);
    setDuration(null);
    startTime.current = performance.now();

    try {
      // Ask again after saving, including tools required by pipeline steps.
      const deps = await ipc.checkActionDependencies(action.id);
      const status = Object.values(deps).find(dep => dep.source === 'missing');
      if (status) {
        setRunning(false);
        setConsentTool(status.tool);
        return;
      }
      startTime.current = performance.now();
      activeJobId.current = await ipc.invokeAction(action.id, [samplePath], null);
      // A quick job can finish before its id reaches us.
      settle(await ipc.jobSnapshot());
    } catch (error) {
      setRunning(false);
      setDuration(Math.round(performance.now() - startTime.current));
      setResult({
        status: 'failed',
        message: errorText(error),
      });
    }
  }

  async function saveAndRun() {
    if (!onSave || !canSave || running) return;
    const savedOk = await onSave();
    if (savedOk) await runTest(true);
  }

  useEffect(() => {
    let alive = true;
    const subscription = listen<JobSnapshot>('jobs:updated', ({ payload }) => {
      if (alive && activeJobId.current) settle(payload);
    });

    return () => {
      alive = false;
      void subscription.then(unlisten => unlisten()).catch(() => {});
    };
  }, []);

  return (
    <div className="test-sandbox-card">
      <div className="sandbox-header">
        <h4>Action test</h4>
        <p>
          Runs the saved action on the selected original file. The action can modify that file or
          perform its normal side effects; this run is not isolated.
        </p>
      </div>

      {toolStatus && (
        <div className={`tool-resolution-banner ${toolFound ? 'found' : 'missing'}`}>
          {toolFound ? (
            <>
              <CheckCircle2 size={16} />
              <span>
                <strong>Tool available ({toolStatus.source}):</strong> <code>{toolStatus.path}</code>
              </span>
            </>
          ) : (
            <>
              <XCircle size={16} />
              <div className="tool-missing-row">
                <span>
                  <strong>Tool missing:</strong> <code>{toolStatus.tool}</code> could not be found.
                </span>
                <button
                  type="button"
                  className="button accent sm icon-text"
                  onClick={() => setConsentTool(toolStatus.tool)}
                >
                  <Download size={13} /> Install Tool
                </button>
              </div>
            </>
          )}
        </div>
      )}

      <div className="sandbox-controls">
        <div className="sample-file-field">
          <label htmlFor={sampleInputId}>Original file to use:</label>
          <div className="file-input-row">
            <input
              id={sampleInputId}
              type="text"
              className="mono"
              value={samplePath}
              onChange={e => setSamplePath(e.target.value)}
              placeholder="/path/to/sample/file.ext"
            />
            <button
              type="button"
              className="button secondary"
              onClick={() => void chooseFile()}
              title="Browse files"
            >
              <FolderOpen size={15} /> Browse…
            </button>
          </div>
        </div>

        {needsSave && (
          <div className="sandbox-dirty-notice" role="status">
            <span>Save your changes before testing so the runner uses the updated configuration.</span>
          </div>
        )}

        <div className="footer-buttons">
          {needsSave && onSave && (
            <button
              type="button"
              className="button accent"
              disabled={running || !canSave || !samplePath.trim()}
              onClick={() => void saveAndRun()}
            >
              {running ? <LoaderCircle size={15} className="spinning" /> : <Play size={15} />}
              Save &amp; Run Test
            </button>
          )}
          <button
            type="button"
            className="button accent run-test-btn"
            disabled={running || needsSave || !samplePath.trim()}
            onClick={() => void runTest()}
          >
            {running ? <LoaderCircle size={15} className="spinning" /> : <Play size={15} />}
            {running ? 'Executing action…' : 'Run Test Now'}
          </button>
        </div>
      </div>

      {result && (
        <div className={`sandbox-result-box ${result.status}`}>
          <div className="result-header">
            <span className="result-status-tag">
              {result.status === 'succeeded' ? <CheckCircle2 size={14} /> : <XCircle size={14} />}
              {result.status.toUpperCase()}
            </span>
            {duration !== null && (
              <span className="result-duration">
                <Clock size={13} /> {duration} ms
              </span>
            )}
          </div>
          <div className="result-output-log mono">
            <FileCode size={13} />
            <span>{result.message}</span>
          </div>
        </div>
      )}

      {consentTool && (
        <ToolConsentDialog
          toolId={consentTool}
          onClose={() => setConsentTool(null)}
          onInstalled={() => {
            setConsentTool(null);
            onDependenciesRefresh?.();
          }}
        />
      )}
    </div>
  );
}
