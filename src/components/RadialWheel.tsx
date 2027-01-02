import { listen } from '@tauri-apps/api/event';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { ArrowLeft, ChevronLeft, ChevronRight, FileStack, MousePointer2, Upload } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { errorText, ipc } from '../ipc';
import type { ActionDescriptor, WheelPresentation } from '../types/actions';
import { describeFiles, extensionOf } from './fileKinds';
import { leaveTime, Presence } from './motion';
import ToolConsentDialog from './ToolConsentDialog';
import { Wheel, type Arrival } from './Wheel';
import { wheelAutoClose } from './wheelAutoClose';
import { hitWedge, wheelPageSize as pageSize } from './wheelGeometry';

// Wry sends GTK widget coordinates and AppKit points, but Win32 screen pixels.
const physicalDragCoordinates = navigator.userAgent.includes('Windows');
const empty: WheelPresentation = { files: [], actions: [], dragSession: null, modifierKey: 'Shift' };
type Point = { x: number; y: number };
type WheelInvocation = { actionId: string; files: string[]; session: number | null; format?: string };
/** An action that waits for one of its output formats. With a session, its drop is already claimed. */
type Choice = { action: ActionDescriptor; files: string[]; session: number | null; openedAt: number };
/** Ignores the second click of a double-click, which would land on a format. */
const doubleClickGuard = 250;
/** How long the wheel takes to send off the chosen action. `--send` in styles.css is the same time. */
const sendTime = 220;
type Closing = 'dismissed' | 'chosen';

export default function RadialWheel() {
  const [selection, setSelection] = useState(empty);
  const [drag, setDrag] = useState<WheelPresentation | null>(null);
  const [point, setPoint] = useState<Point | null>(null);
  const [page, setPage] = useState(0);
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [consentTool, setConsentTool] = useState<{ id: string; request: WheelInvocation } | null>(null);
  const [choice, setChoice] = useState<Choice | null>(null);
  const [arrival, setArrival] = useState<Arrival>({ key: 0, from: 'open' });
  const [opened, setOpened] = useState(0);
  const [closing, setClosing] = useState<Closing | null>(null);
  const [chosenId, setChosenId] = useState<string>();
  const model = useRef({
    selection: empty, drag: null as WheelPresentation | null, page: 0, choice: null as Choice | null,
    /** Counts the times the wheel opened. */
    opened: 0,
    /** Settles when the wheel that is on its way out is hidden. */
    closing: null as Promise<void> | null,
  });
  const touch = useRef(() => {});
  const invoking = useRef<WheelInvocation | null>(null);
  const active = drag ?? selection;
  const dragSession = selection.dragSession;
  const dropRequired = dragSession !== null;
  const slices = choice ? formatSlices(choice.action) : active.actions;
  const pages = Math.max(1, Math.ceil(slices.length / pageSize));
  const visiblePage = Math.min(page, pages - 1);
  const actions = slices.slice(visiblePage * pageSize, (visiblePage + 1) * pageSize);
  const hovered = point ? hitWedge(point.x, point.y, actions.length) : null;
  const extensions = new Set(active.files.map(extensionOf));

  function changeChoice(next: Choice | null) {
    model.current.choice = next;
    setChoice(next);
    turnPage(0, next ? 'hub' : 'rim');
    touch.current();
  }

  /** Runs an action, or first shows its output formats when it has several. */
  async function start(action: ActionDescriptor, files: string[], session: number | null) {
    if (invoking.current || model.current.closing) return;
    const formats = formatSlices(action);
    if (formats.length < 2) {
      setChosenId(action.id);
      await execute({ actionId: action.id, files, session, format: action.output.formats?.[0]?.label });
      return;
    }
    const request: WheelInvocation = { actionId: action.id, files, session };
    if (session !== null) {
      // The wheel cannot take the focus or a click until the drop is claimed.
      invoking.current = request;
      try {
        await ipc.claimDragAction(action.id, files, session);
        await ipc.prepareWheelConsent(session);
      } catch (error) {
        if (invoking.current === request) {
          await dismissWheel(session).catch(() => {});
          setNotice(errorText(error));
        }
        return;
      }
      if (invoking.current !== request) return;
      invoking.current = null;
    }
    setNotice('');
    changeChoice({ action, files, session, openedAt: performance.now() });
  }

  function select(slice: ActionDescriptor) {
    if (invoking.current || model.current.closing) return;
    const current = model.current.choice;
    if (!current) {
      void start(slice, (model.current.drag ?? model.current.selection).files, null);
    } else if (performance.now() - current.openedAt >= doubleClickGuard) {
      setChosenId(slice.id);
      void execute({ actionId: current.action.id, files: current.files, session: current.session, format: slice.label });
    }
  }

  /** Goes back from the formats to the actions. After a native drop there is nothing to go back to. */
  function leave() {
    if (model.current.closing) return;
    const current = model.current.choice;
    if (current && current.session === null && !invoking.current) changeChoice(null);
    else void dismissWheel(model.current.selection.dragSession).catch(error => setNotice(errorText(error)));
  }

  async function execute(request: WheelInvocation, accepted = false) {
    if (accepted ? invoking.current !== request : invoking.current !== null) return;
    invoking.current = request;
    setBusy(true);
    setNotice('');
    setConsentTool(null);
    const { actionId, files, session, format } = request;
    let awaitingConsent = false;
    try {
      if (!accepted && session !== null && !model.current.choice) {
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
      await ipc.invokeAction(actionId, files, session, format);
      if (invoking.current === request) await hideWheel(session, 'chosen');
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
        // The chosen slice is the last thing to fade, so it stays marked until the wheel opens again.
        if (!model.current.closing) setChosenId(undefined);
      }
    }
  }

  /** Lets the wheel animate out, then hides its window. */
  function hideWheel(session: number | null, way: Closing = 'dismissed') {
    const current = model.current;
    current.closing ??= (async () => {
      const { opened } = current;
      setClosing(way);
      await new Promise(resolve => setTimeout(resolve, way === 'chosen' ? sendTime : leaveTime));
      // It opened again meanwhile, so the window belongs to the new wheel.
      if (current.opened !== opened) return;
      try {
        await (session === null ? getCurrentWindow().hide() : ipc.closeDragWheel(session));
      } catch (error) {
        current.closing = null;
        setClosing(null);
        throw error;
      }
    })();
    return current.closing;
  }

  function dismissWheel(session: number | null) {
    invoking.current = null;
    setConsentTool(null);
    setBusy(false);
    setChosenId(undefined);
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
      nativeDrag: () => latest.selection.dragSession !== null && latest.choice === null,
      busy: () => invoking.current !== null || latest.drag !== null,
      hasFiles: () => latest.selection.files.length > 0,
      hasFocus: () => document.hasFocus(),
      close: () => { void hideWheel(latest.choice?.session ?? null).catch(fail); },
    });
    touch.current = autoClose.touch;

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
      latest.choice = null;
      setChoice(null);
      setSelection(payload);
      setPage(0);
      setNotice('');
      setChosenId(undefined);
      setArrival(({ key }) => ({ key, from: 'open' }));
      autoClose.touch();
    }

    /** Opens the wheel again from its center, also when it was on its way out. */
    function open(payload: WheelPresentation) {
      latest.opened += 1;
      latest.closing = null;
      setOpened(latest.opened);
      setClosing(null);
      setArrival(({ key }) => ({ key: key + 1, from: 'open' }));
      present(payload);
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
        open(payload);
      }).then(async unlisten => {
        if (alive) {
          void ipc.wheelState().then(payload => {
            if (alive && !presentationEvent) open(payload);
          }).catch(fail);
        }
        return unlisten;
      }),
      // The backend hides the window itself once the wheel had time to leave.
      listen('wheel:dismiss', () => {
        latest.closing ??= Promise.resolve();
        setClosing('dismissed');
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
        // A claimed drop still needs its format, so it does not take another one.
        if (invoking.current || latest.closing || (latest.choice && latest.choice.session !== null)) return;
        switch (payload.type) {
          case 'enter': {
            latest.choice = null;
            setChoice(null);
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
                  ? start(target, payload.paths, dragSession)
                  : hideWheel(dragSession);
              }).catch(fail);
              break;
            }
            const target = actionAtDrop(matched, page, payloadPosition);
            present({ ...latest.selection, files: payload.paths, actions: matched });
            if (target) {
              void start(target, payload.paths, null);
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
      if (latest.closing || document.querySelector('dialog[open]')) return;
      if (event.key === 'Escape') {
        leave();
        return;
      }
      const slices = latest.choice ? formatSlices(latest.choice.action) : (latest.drag ?? latest.selection).actions;
      const totalPages = Math.max(1, Math.ceil(slices.length / pageSize));
      if (event.key === 'ArrowLeft' && totalPages > 1) {
        event.preventDefault();
        turnPage((latest.page - 1 + totalPages) % totalPages, 'previous');
      } else if (event.key === 'ArrowRight' && totalPages > 1) {
        event.preventDefault();
        turnPage((latest.page + 1) % totalPages, 'next');
      } else if (
        (latest.selection.dragSession === null || latest.choice)
        && !event.ctrlKey
        && !event.metaKey
        && !event.altKey
        && /^[1-8]$/.test(event.key)
      ) {
        const index = Number(event.key) - 1;
        const pageActions = slices.slice(latest.page * pageSize, (latest.page + 1) * pageSize);
        const target = pageActions[index];
        if (target) {
          event.preventDefault();
          select(target);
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

  function turnPage(next: number, from: Arrival['from']) {
    setArrival(({ key }) => ({ key: key + 1, from }));
    model.current.page = next;
    setPage(next);
    setPoint(null);
  }

  const captionText = choice
    ? null
    : actions.length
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
      data-closing={closing ?? undefined}
      onWheel={event => {
        if (consentTool || pages <= 1 || Math.abs(event.deltaY) < 4) return;
        const delta = event.deltaY > 0 ? 1 : -1;
        turnPage((visiblePage + delta + pages) % pages, delta > 0 ? 'next' : 'previous');
      }}
    >
      <div key={`disc-${opened}`} className="wheel-disc" />
      <Wheel
        actions={actions}
        ariaLabel={choice ? 'Output formats' : 'Matching actions'}
        activeIndex={hovered}
        chosenId={chosenId}
        arrival={arrival}
        disabled={busy || closing !== null || (dropRequired && !choice)}
        onHover={setPoint}
        onSelect={select}
      >
        <button key={`hub-${opened}`} type="button" className={`wheel-hub ${drag ? 'dragging' : ''}`} aria-label={choice?.session === null ? 'Back to actions' : 'Hide radial wheel'}
          onClick={leave}>
          {choice?.session === null ? <ArrowLeft size={22} /> : active.files.length ? <FileStack size={22} /> : <Upload size={22} />}
          <strong>{active.files.length ? describeFiles(active.files) : 'Drop files'}</strong>
          <span>{choice ? 'Choose a format' : active.files.length
            ? (extensions.size > 1 ? 'Mixed types' : [...extensions][0]?.toUpperCase() || 'Selected')
            : dropRequired ? `Release ${selection.modifierKey.replace('+', ' + ')} to close` : 'Esc to close'}</span>
        </button>
      </Wheel>
      {(notice || pages > 1 || captionText) && (
        <div className="wheel-caption" aria-live="polite">
          {notice ? (
            <span className="wheel-notice">{notice}</span>
          ) : (
            <div className="wheel-caption-row">
              {pages > 1 && (
                <div className="wheel-pages">
                  <button type="button" aria-label="Previous actions" disabled={visiblePage === 0} onClick={() => turnPage(visiblePage - 1, 'previous')}><ChevronLeft size={17} /></button>
                  <span>{visiblePage + 1} / {pages}</span>
                  <button type="button" aria-label="Next actions" disabled={visiblePage === pages - 1} onClick={() => turnPage(visiblePage + 1, 'next')}><ChevronRight size={17} /></button>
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
      <Presence>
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
      </Presence>
    </main>
  );
}

/** The output formats of an action, drawn as slices of the wheel. */
function formatSlices(action: ActionDescriptor): ActionDescriptor[] {
  if (action.output.mode !== 'file') return [];
  return (action.output.formats ?? []).map(({ label }) => ({ ...action, id: `${action.id}/${label}`, label }));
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
