import { listen } from '@tauri-apps/api/event';
import { open } from '@tauri-apps/plugin-dialog';
import { LoaderCircle } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { errorText, ipc } from '../../ipc';
import type { ActionDescriptor, JobSnapshot } from '../../types/actions';
import ToolConsentDialog from '../ToolConsentDialog';

export function TestRun({ action, beforeRun, onToolInstalled }: {
  action: ActionDescriptor;
  /** Saves pending edits. Resolves to false when they cannot be saved. */
  beforeRun: () => Promise<boolean>;
  onToolInstalled: () => void;
}) {
  const [sample, setSample] = useState('');
  const [chosen, setChosen] = useState('');
  const formats = action.output.mode === 'file' ? action.output.formats ?? [] : [];
  const format = formats.find(item => item.label === chosen) ?? formats[0];
  const [running, setRunning] = useState(false);
  const [consentTool, setConsentTool] = useState<string | null>(null);
  const [result, setResult] = useState<{ failed: boolean; text: string } | null>(null);
  const jobId = useRef<string | null>(null);
  const started = useRef(0);

  function finish(failed: boolean, message: string) {
    jobId.current = null;
    setRunning(false);
    setResult({ failed, text: `${message} (${((performance.now() - started.current) / 1000).toFixed(1)} s)` });
  }

  function settle(snapshot: JobSnapshot) {
    const job = snapshot.jobs.find(item => item.jobId === jobId.current);
    if (job && ['succeeded', 'failed', 'cancelled'].includes(job.status)) {
      finish(job.status !== 'succeeded', job.message || `Action ${job.status}`);
    }
  }

  async function run(file: string) {
    setRunning(true);
    setResult(null);
    started.current = performance.now();
    try {
      if (!await beforeRun()) throw new Error('Finish the action before you test it.');
      // Includes the tools that pipeline steps need.
      const missing = Object.values(await ipc.checkActionDependencies(action.id)).find(tool => tool.source === 'missing');
      if (missing) {
        setRunning(false);
        setConsentTool(missing.tool);
        return;
      }
      started.current = performance.now();
      jobId.current = await ipc.invokeAction(action.id, [file], null, format?.label);
      // A quick job can finish before its id reaches us.
      settle(await ipc.jobSnapshot());
    } catch (error) {
      finish(true, errorText(error));
    }
  }

  async function choose() {
    try {
      const file = await open({ multiple: false, directory: false, title: 'Choose a file to test with' });
      if (typeof file !== 'string') return;
      setSample(file);
      await run(file);
    } catch (error) {
      finish(true, errorText(error));
    }
  }

  useEffect(() => {
    let alive = true;
    const subscription = listen<JobSnapshot>('jobs:updated', ({ payload }) => {
      if (alive && jobId.current) settle(payload);
    });
    return () => {
      alive = false;
      void subscription.then(unlisten => unlisten()).catch(() => {});
    };
  }, []);

  return (
    <div className="field">
      <span>Test</span>
      <small>Runs for real on the file you choose, and can change it.</small>
      <div className="button-row">
        {format && (
          <select aria-label="Format to test" value={format.label} disabled={running} onChange={event => setChosen(event.target.value)}>
            {formats.map((item, index) => <option key={index} value={item.label}>{item.label}</option>)}
          </select>
        )}
        <button type="button" className="button" disabled={running} onClick={() => void choose()}>
          {running && <LoaderCircle size={15} className="spinning" />}
          {running ? 'Running' : 'Choose a file'}
        </button>
        {sample && !running && (
          <button type="button" className="button" title={sample} onClick={() => void run(sample)}>Run again</button>
        )}
      </div>
      {result && <p className={`test-result ${result.failed ? 'failed' : ''}`} role="status">{result.text}</p>}
      {consentTool && (
        <ToolConsentDialog
          toolId={consentTool}
          onClose={() => setConsentTool(null)}
          onInstalled={() => {
            setConsentTool(null);
            onToolInstalled();
          }}
        />
      )}
    </div>
  );
}
