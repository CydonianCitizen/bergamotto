import { Channel } from '@tauri-apps/api/core';
import { ExternalLink } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { errorText, ipc } from '../ipc';
import type { ManagedToolInfo, ToolDownloadProgress } from '../types/actions';
import { CopyButton } from './CopyButton';

interface ToolConsentDialogProps {
  toolId: string;
  onInstalled?: () => void;
  onClose: () => void;
}

export default function ToolConsentDialog({
  toolId,
  onInstalled,
  onClose,
}: ToolConsentDialogProps) {
  const dialog = useRef<HTMLDialogElement>(null);
  const installation = useRef<{ id: string; cancelled: boolean } | null>(null);
  const [toolInfo, setToolInfo] = useState<ManagedToolInfo | null>(null);
  const [loading, setLoading] = useState(true);
  const [downloading, setDownloading] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [progress, setProgress] = useState<ToolDownloadProgress | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!dialog.current?.open) dialog.current?.showModal();
    let alive = true;

    void ipc
      .getManagedToolsStatus(toolId)
      .then(tools => {
        if (!alive) return;
        const found = tools.find(t => t.id === toolId);
        setToolInfo(found ?? null);
        setLoading(false);
      })
      .catch(err => {
        if (!alive) return;
        setError(errorText(err));
        setLoading(false);
      });

    return () => {
      alive = false;
      installation.current = null;
    };
  }, [toolId]);

  async function handleInstall() {
    if (installation.current) return;
    const request = { id: crypto.randomUUID(), cancelled: false };
    installation.current = request;
    setDownloading(true);
    setError(null);
    const channel = new Channel<ToolDownloadProgress>(update => {
      if (installation.current === request && !request.cancelled) setProgress(update);
    });

    try {
      const installed = await ipc.installManagedTool(toolId, request.id, channel);
      if (installation.current === request) {
        setToolInfo(installed);
        if (!request.cancelled) onInstalled?.();
      }
    } catch (err) {
      if (installation.current === request && !request.cancelled) setError(errorText(err));
    } finally {
      if (installation.current === request) {
        installation.current = null;
        setDownloading(false);
        setCancelling(false);
        setProgress(null);
      }
    }
  }

  async function handleCancelDownload() {
    const request = installation.current;
    if (!request || !progress || cancelling) return;
    request.cancelled = true;
    setCancelling(true);
    try {
      await ipc.cancelManagedToolDownload(toolId, request.id);
    } catch (err) {
      if (installation.current === request) {
        setError(errorText(err));
        setCancelling(false);
      }
    }
  }

  function formatBytes(bytes: number): string {
    if (bytes <= 0) return '0 B';
    const mb = bytes / (1024 * 1024);
    if (mb >= 1) return `${mb.toFixed(1)} MB`;
    return `${(bytes / 1024).toFixed(0)} KB`;
  }

  const percent =
    progress?.totalBytes && progress.totalBytes > 0
      ? Math.min(100, Math.round((progress.downloadedBytes / progress.totalBytes) * 100))
      : null;

  return (
    <dialog
      ref={dialog}
      className="sheet consent-sheet"
      aria-labelledby="consent-title"
      onCancel={event => {
        event.preventDefault();
        if (!downloading) onClose();
      }}
    >
      <h2 id="consent-title">Install {toolInfo?.name ?? toolId}?</h2>
      <p>{toolInfo?.description ?? 'This action needs another program to run.'}</p>

      {loading ? (
        <p className="list-empty">Loading details</p>
      ) : !toolInfo ? (
        <p className="error-text" role="alert">
          {error || `Install "${toolId}" yourself, or set its path in Settings.`}
        </p>
      ) : (
        <>
          <div className="card">
            <div className="row">
              <span>Download</span>
              <span className="row-value">
                {toolInfo.estimatedSizeBytes > 0 ? `About ${formatBytes(toolInfo.estimatedSizeBytes)}` : 'Unknown size'}
                {toolInfo.version ? `, version ${toolInfo.version}` : ''}
              </span>
            </div>
            <div className="row">
              <span>License</span>
              <a className="row-value" href={toolInfo.licenseUrl} target="_blank" rel="noreferrer">
                {toolInfo.licenseName}{toolInfo.isCopyleft && ' (copyleft)'} <ExternalLink size={13} />
              </a>
            </div>
            <div className="row">
              <span>Source code</span>
              <a className="row-value" href={toolInfo.sourceUrl} target="_blank" rel="noreferrer">
                View <ExternalLink size={13} />
              </a>
            </div>
          </div>

          {toolInfo.supportedOnCurrentPlatform && !downloading && (
            <p className="group-note">By downloading, you agree to its license terms.</p>
          )}
          {!toolInfo.supportedOnCurrentPlatform && toolInfo.manualInstructions && (
            <>
              <p className="group-note">Bergamotto cannot download it on this system. Install it with this command:</p>
              <div className="command-line">
                <code>{toolInfo.manualInstructions}</code>
                <CopyButton text={toolInfo.manualInstructions} />
              </div>
            </>
          )}

          {downloading && (
            <div className="download" role="status">
              <span>
                {cancelling ? 'Cancelling' : progress?.stage === 'extracting'
                  ? 'Unpacking'
                  : progress?.stage === 'verifying'
                  ? 'Checking'
                  : progress ? 'Downloading' : 'Preparing'}
                {progress?.stage === 'downloading' && (
                  <small>
                    {formatBytes(progress.downloadedBytes)}
                    {progress.totalBytes ? ` of ${formatBytes(progress.totalBytes)}` : ''}
                  </small>
                )}
              </span>
              {progress?.stage === 'downloading' && percent !== null && <progress value={percent} max={100} aria-label="Download" />}
            </div>
          )}

          {error && <p className="error-text" role="alert">{error}</p>}
        </>
      )}

      <div className="sheet-actions">
        {downloading ? (
          <button type="button" className="button" onClick={handleCancelDownload} disabled={!progress || cancelling}>
            Cancel download
          </button>
        ) : (
          <>
            <button type="button" className="button" onClick={onClose}>Cancel</button>
            {toolInfo?.supportedOnCurrentPlatform && (
              <button type="button" className="button primary" onClick={handleInstall}>Install</button>
            )}
          </>
        )}
      </div>
    </dialog>
  );
}
