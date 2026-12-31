import { listen } from '@tauri-apps/api/event';
import { AlertCircle, Check, LoaderCircle, Minus, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { errorText, ipc } from '../ipc';
import type { JobProgress, JobSnapshot } from '../types/actions';
import { CopyButton } from './CopyButton';

export function JobPill({ job, showOutput }: { job: JobProgress; showOutput: boolean }) {
  const [error, setError] = useState('');
  const [output, setOutput] = useState<string | null>(null);
  const [loadingOutput, setLoadingOutput] = useState(false);
  const Icon = { running: LoaderCircle, cancelling: LoaderCircle, succeeded: Check, failed: AlertCircle, cancelled: Minus }[job.status];
  const active = job.status === 'running' || job.status === 'cancelling';
  const detail = error || (job.hasOutput && !showOutput ? 'Its output is in Recent jobs' : job.message);

  async function toggleOutput() {
    if (output !== null) {
      setOutput(null);
      return;
    }
    setLoadingOutput(true);
    setError('');
    try {
      setOutput(await ipc.jobOutput(job.jobId));
    } catch (reason) {
      setError(errorText(reason));
    } finally {
      setLoadingOutput(false);
    }
  }

  return (
    <article className={`hud-pill ${job.status}`}>
      <div className="hud-icon"><Icon size={19} className={active ? 'spinning' : ''} /></div>
      <div className="hud-copy">
        <div className="hud-title-row">
          <strong>{job.label}</strong>
          {job.status === 'failed' && detail && (
            <CopyButton text={job.message} className="hud-copy-btn" ariaLabel="Copy error details" onError={setError} />
          )}
        </div>
        <p title={detail} aria-live={error ? 'polite' : undefined}>{detail}</p>
        <progress value={job.fraction} max={1} aria-label={`${job.label} progress`} />
        {showOutput && job.hasOutput && (
          <div className="job-output">
            <button type="button" className="button small" aria-expanded={output !== null}
              disabled={loadingOutput} onClick={() => void toggleOutput()}>
              {loadingOutput ? 'Loading output…' : output === null ? 'View output' : 'Hide output'}
            </button>
            {output !== null && <pre tabIndex={0} aria-label={`${job.label} output`}>{output}</pre>}
          </div>
        )}
      </div>
      <button type="button" className="hud-close" aria-label={active ? 'Cancel job' : 'Dismiss job'} disabled={job.status === 'cancelling'}
        onClick={() => void (active ? ipc.cancelJob(job.jobId) : ipc.dismissJob(job.jobId)).catch(error => setError(errorText(error)))}>
        <X size={17} />
      </button>
    </article>
  );
}

function Jobs({ inStudio = false }: { inStudio?: boolean }) {
  const [snapshot, setSnapshot] = useState<JobSnapshot>({ revision: -1, jobs: [] });
  const [error, setError] = useState('');
  useEffect(() => {
    let alive = true;
    function update(next: JobSnapshot) {
      if (alive) setSnapshot(current => next.revision >= current.revision ? next : current);
    }
    function fail(error: unknown) {
      if (alive) setError(errorText(error));
    }
    const subscription = listen<JobSnapshot>('jobs:updated', ({ payload }) => update(payload));
    void subscription.then(() => ipc.jobSnapshot()).then(update).catch(fail);
    return () => {
      alive = false;
      void subscription.then(unlisten => unlisten()).catch(() => {});
    };
  }, []);

  return <>
    {error && <p className="error-text" role="alert">{error}</p>}
    {inStudio && !error && !snapshot.jobs.length &&
      <p className="list-empty">{snapshot.revision < 0 ? 'Loading jobs' : 'Nothing yet. Drop files on the wheel to start one.'}</p>}
    {snapshot.jobs.filter(job => inStudio || job.showInHud)
      .map(job => <JobPill key={job.jobId} job={job} showOutput={inStudio} />)}
  </>;
}

export function JobDialog({ close }: { close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => { dialog.current?.showModal(); }, []);
  function dismiss() {
    dialog.current?.close();
    close();
  }
  return (
    <dialog ref={dialog} className="sheet job-dialog" aria-labelledby="job-dialog-title"
      onCancel={event => { event.preventDefault(); dismiss(); }}>
      <header>
        <h2 id="job-dialog-title">Recent jobs</h2>
        <button type="button" className="icon-button" aria-label="Close jobs" onClick={dismiss}><X size={18} /></button>
      </header>
      <div className="job-list"><Jobs inStudio /></div>
    </dialog>
  );
}

export default function ProgressHud() {
  const view = useRef<HTMLElement>(null);
  const list = useRef<HTMLDivElement>(null);
  // An error can wrap to several lines, so the window follows the height of the first three jobs.
  useEffect(() => {
    const observer = new ResizeObserver(() => {
      const last = list.current?.children[Math.min(3, list.current.children.length) - 1];
      if (!view.current || !last) return;
      const { top } = list.current!.getBoundingClientRect();
      const { paddingTop, paddingBottom } = getComputedStyle(view.current);
      const height = last.getBoundingClientRect().bottom - top + parseFloat(paddingTop) + parseFloat(paddingBottom);
      void ipc.resizeHud(height).catch(() => {});
    });
    observer.observe(list.current!);
    return () => observer.disconnect();
  }, []);
  return (
    <main ref={view} className="hud-view" aria-label="Job progress">
      <div ref={list} className="hud-list"><Jobs /></div>
    </main>
  );
}
