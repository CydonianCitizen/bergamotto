import { listen } from '@tauri-apps/api/event';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { ChevronLeft, ChevronRight, FileStack, MousePointer2, Upload } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { errorText, ipc } from '../ipc';
import type { ActionDescriptor, WheelPresentation } from '../types/actions';
import ToolConsentDialog from './ToolConsentDialog';
import { WheelSvg } from './WheelSvg';
import { wheelAutoClose } from './wheelAutoClose';
import { hitWedge, wheelPageSize as pageSize } from './wheelGeometry';

// Wry sends GTK widget coordinates and AppKit points, but Win32 screen pixels.
const physicalDragCoordinates = navigator.userAgent.includes('Windows');
const empty: WheelPresentation = { files: [], actions: [], dragSession: null, modifierKey: 'Shift' };
type Point = { x: number; y: number };
type WheelInvocation = { actionId: string; files: string[]; session: number | null };

export default function RadialWheel() {
  const [selection, setSelection] = useState(empty);
  const [drag, setDrag] = useState<WheelPresentation | null>(null);
  const [point, setPoint] = useState<Point | null>(null);
  const [page, setPage] = useState(0);
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [consentTool, setConsentTool] = useState<{ id: string; request: WheelInvocation } | null>(null);
  const model = useRef({ selection: empty, drag: null as WheelPresentation | null, page: 0 });
  const invoking = useRef<WheelInvocation | null>(null);
  const active = drag ?? selection;
  const dragSession = selection.dragSession;
  const dropRequired = dragSession !== null;
  const pages = Math.max(1, Math.ceil(active.actions.length / pageSize));
  const visiblePage = Math.min(page, pages - 1);
  const actions = active.actions.slice(visiblePage * pageSize, (visiblePage + 1) * pageSize);
  const hovered = point ? hitWedge(point.x, point.y, actions.length) : null;
  const extensions = new Set(active.files.map(file => {
    const name = file.split(/[/\\]/).at(-1) ?? '';
    const dot = name.lastIndexOf('.');
    return dot > 0 ? name.slice(dot + 1).toUpperCase() : '';
  }));

  async function execute(request: WheelInvocation, accepted = false) {
    if (accepted ? invoking.current !== request : invoking.current !== null) return;
    invoking.current = request;
    setBusy(true);
    setNotice('');
    setConsentTool(null);
    const { actionId, files, session } = request;
    let awaitingConsent = false;
    try {
      if (!accepted && session !== null) {
        await ipc.claimDragAction(actionId, files, session);
        if (invoking.current !== request) return;
      }
      const deps = await ipc.checkActionDependencies(actionId);
      if (invoking.current !== request) return;
      const status = Object.values(deps).find(dep => dep.source === 'missing');
      if (status) {
        if (accepted && status.tool === consentTool?.id) {
          throw new Error(status.message || `${status.tool} is still unavailable. Check your tool paths in Settings.`);
        }
        if (!accepted) await ipc.prepareWheelConsent(session);
        if (invoking.current !== request) return;
        awaitingConsent = true;
        setConsentTool({ id: status.tool, request });
        return;
      }
      await ipc.invokeAction(actionId, files, session);
      if (invoking.current === request) await hideWheel(session);
    } catch (error) {
      if (invoking.current === request) {
        setNotice(errorText(error));
        if (session !== null) {
          await hideWheel(session).catch(closeError => {
            if (invoking.current === request) setNotice(errorText(closeError));
          });
        }
      }
    } finally {
      if (!awaitingConsent && invoking.current === request) {
        invoking.current = null;
        setBusy(false);
      }
    }
  }

  function hideWheel(session: number | null) {
    return session === null ? getCurrentWindow().hide() : ipc.closeDragWheel(session);
  }

  function dismissWheel(session: number | null) {
    invoking.current = null;
    setConsentTool(null);
    setBusy(false);
    return hideWheel(session);
  }

  useEffect(() => {
    let alive = true;
    let revision = 0;
    let dragRevision = 0;
    let presentationEvent = false;
    let pendingMatch: Promise<ActionDescriptor[]> | null = null;
    const latest = model.current;
    const autoClose = wheelAutoClose({
      nativeDrag: () => latest.selection.dragSession !== null,
      busy: () => invoking.current !== null || latest.drag !== null,
      hasFiles: () => latest.selection.files.length > 0,
      hasFocus: () => document.hasFocus(),
      close: () => { void hideWheel(null).catch(fail); },
    });

    function clearDrag() {
      dragRevision += 1;
      pendingMatch = null;
      latest.drag = null;
      setDrag(null);
      setPoint(null);
    }

    function present(payload: WheelPresentation) {
      revision += 1;
      clearDrag();
      invoking.current = null;
      setConsentTool(null);
      setBusy(false);
      latest.selection = payload;
      latest.page = 0;
      setSelection(payload);
      setPage(0);
      setNotice('');
      autoClose.touch();
    }

    function fail(error: unknown) {
      if (alive) setNotice(errorText(error));
    }

    function logical(position: Point) {
      const scale = physicalDragCoordinates ? window.devicePixelRatio : 1;
      return { x: position.x / scale, y: position.y / scale };
    }

    const subscriptions = [
      listen<WheelPresentation>('wheel:present', ({ payload }) => {
        presentationEvent = true;
        present(payload);
      }).then(async unlisten => {
        if (alive) {
          void ipc.wheelState().then(payload => {
            if (alive && !presentationEvent) present(payload);
          }).catch(fail);
        }
        return unlisten;
      }),
      listen('actions:updated', () => {
        const files = latest.selection.files;
        if (!files.length) return;
        const request = ++revision;
        void ipc.matchActions(files).then(actions => {
          if (alive && request === revision) {
            latest.selection = { ...latest.selection, actions };
            setSelection(latest.selection);
          }
        }).catch(fail);
      }),
      getCurrentWindow().onDragDropEvent(({ payload }) => {
        if (invoking.current) return;
        switch (payload.type) {
          case 'enter': {
            const { files, actions } = latest.selection;
            const knownFiles = sameFiles(files, payload.paths);
            const request = ++dragRevision;
            latest.drag = { ...latest.selection, files: payload.paths, actions: knownFiles ? actions : [] };
            setDrag(latest.drag);
            setPoint(logical(payload.position));
            setNotice('');
            pendingMatch = ipc.matchActions(payload.paths);
            void pendingMatch.then(actions => {
              if (alive && request === dragRevision) {
                latest.drag = { ...latest.selection, files: payload.paths, actions };
                setDrag(latest.drag);
              }
            }).catch(fail);
            break;
          }
          case 'over':
            setPoint(logical(payload.position));
            break;
          case 'leave':
            clearDrag();
            autoClose.touch();
            break;
          case 'drop': {
            const { dragSession } = latest.selection;
            const payloadPosition = logical(payload.position);
            const preview = latest.drag ?? latest.selection;
            const previewMatches = sameFiles(preview.files, payload.paths);
            const matched = previewMatches ? preview.actions : [];
            const page = latest.page;
            if (dragSession !== null) {
              const matching = previewMatches && matched.length ? Promise.resolve(matched)
                : (previewMatches ? pendingMatch : null) ?? ipc.matchActions(payload.paths);
              clearDrag();
              void matching.then(actions => {
                if (!alive || invoking.current || latest.selection.dragSession !== dragSession) return;
                const target = actionAtDrop(actions, page, payloadPosition);
                return target
                  ? execute({ actionId: target.id, files: payload.paths, session: dragSession })
                  : hideWheel(dragSession);
              }).catch(fail);
              break;
            }
            const target = actionAtDrop(matched, page, payloadPosition);
            present({ ...latest.selection, files: payload.paths, actions: matched });
            if (target) {
              void execute({ actionId: target.id, files: payload.paths, session: null });
            } else {
              const request = revision;
              void ipc.matchActions(payload.paths).then(actions => {
                if (alive && revision === request) {
                  latest.selection = { ...latest.selection, actions };
                  setSelection(latest.selection);
                }
              }).catch(fail);
            }
            break;
          }
        }
      }),
    ];

    function onKeyDown(event: KeyboardEvent) {
      autoClose.touch();
      if (document.querySelector('dialog[open]')) return;
      if (event.key === 'Escape') {
        void dismissWheel(latest.selection.dragSession).catch(fail);
        return;
      }
      const current = latest.drag ?? latest.selection;
      const totalPages = Math.max(1, Math.ceil(current.actions.length / pageSize));
      if (event.key === 'ArrowLeft' && totalPages > 1) {
        event.preventDefault();
        turnPage((latest.page - 1 + totalPages) % totalPages);
      } else if (event.key === 'ArrowRight' && totalPages > 1) {
        event.preventDefault();
        turnPage((latest.page + 1) % totalPages);
      } else if (
        latest.selection.dragSession === null
        && !event.ctrlKey
        && !event.metaKey
        && !event.altKey
        && /^[1-8]$/.test(event.key)
      ) {
        const index = Number(event.key) - 1;
        const pageActions = current.actions.slice(latest.page * pageSize, (latest.page + 1) * pageSize);
        const target = pageActions[index];
        if (target) {
          event.preventDefault();
          void execute({ actionId: target.id, files: current.files, session: null });
        }
      }
    }
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('pointermove', autoClose.touch);
    window.addEventListener('focus', autoClose.touch);
    window.addEventListener('blur', autoClose.blur);
    for (const subscription of subscriptions) void subscription.catch(fail);
    return () => {
      alive = false;
      invoking.current = null;
      autoClose.stop();
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('pointermove', autoClose.touch);
      window.removeEventListener('focus', autoClose.touch);
      window.removeEventListener('blur', autoClose.blur);
      for (const subscription of subscriptions) void subscription.then(unlisten => unlisten()).catch(() => {});
    };
  }, []);

  function turnPage(next: number) {
    model.current.page = next;
    setPage(next);
    setPoint(null);
  }

  const captionText = actions.length
    ? (dropRequired ? (pages > 1 ? 'Drop or scroll for more' : 'Drop files on a slice') : null)
    : active.files.length
    ? 'No matching actions'
    : dropRequired
    ? 'Waiting for files'
    : 'Drop files anywhere on the wheel';

  return (
    <main
      className="wheel-view"
      aria-label="Radial wheel"
      onWheel={event => {
        if (consentTool || pages <= 1 || Math.abs(event.deltaY) < 4) return;
        const delta = event.deltaY > 0 ? 1 : -1;
        turnPage((visiblePage + delta + pages) % pages);
      }}
    >
      <div className="wheel-halo" />
      <WheelSvg
        actions={actions}
        ariaLabel="Matching actions"
        activeIndex={hovered}
        disabled={busy || dropRequired}
        onHover={setPoint}
        onSelect={action => { void execute({ actionId: action.id, files: active.files, session: null }); }}
      />
      <button type="button" className={`wheel-hub ${drag ? 'dragging' : ''}`} aria-label="Hide radial wheel"
        onClick={() => { void dismissWheel(dragSession).catch(error => setNotice(errorText(error))); }}>
        {active.files.length ? <FileStack size={23} /> : <Upload size={23} />}
        <strong>{active.files.length ? `${active.files.length} ${active.files.length === 1 ? 'file' : 'files'}` : 'Drop files'}</strong>
        <span>{active.files.length ? (extensions.size > 1 ? 'Mixed types' : [...extensions][0] || 'Selected') : dropRequired ? `Release ${selection.modifierKey.replace('+', ' + ')} to close` : 'Esc to close'}</span>
      </button>
      {(notice || pages > 1 || captionText) && (
        <div className="wheel-caption" aria-live="polite">
          {notice ? (
            <span className="wheel-notice">{notice}</span>
          ) : (
            <div className="wheel-caption-row">
              {pages > 1 && (
                <div className="wheel-pages">
                  <button type="button" aria-label="Previous actions" disabled={visiblePage === 0} onClick={() => turnPage(visiblePage - 1)}><ChevronLeft size={17} /></button>
                  <span>{visiblePage + 1} / {pages}</span>
                  <button type="button" aria-label="Next actions" disabled={visiblePage === pages - 1} onClick={() => turnPage(visiblePage + 1)}><ChevronRight size={17} /></button>
                </div>
              )}
              {captionText && (
                <span>
                  <MousePointer2 size={12} />
                  {captionText}
                </span>
              )}
            </div>
          )}
        </div>
      )}
      {consentTool && (
        <ToolConsentDialog
          key={consentTool.request.session ?? 'wheel'}
          toolId={consentTool.id}
          onClose={() => {
            if (invoking.current === consentTool.request) {
              void dismissWheel(consentTool.request.session).catch(error => setNotice(errorText(error)));
            }
          }}
          onInstalled={() => { void execute(consentTool.request, true); }}
        />
      )}
    </main>
  );
}

function actionAtDrop(actions: ActionDescriptor[], page: number, position: Point) {
  const lastPage = Math.max(0, Math.ceil(actions.length / pageSize) - 1);
  const start = Math.min(page, lastPage) * pageSize;
  const shown = actions.slice(start, start + pageSize);
  const index = hitWedge(position.x, position.y, shown.length);
  return index === null ? undefined : shown[index];
}

function sameFiles(first: string[], second: string[]) {
  return first.length === second.length && first.every((file, index) => file === second[index]);
}
