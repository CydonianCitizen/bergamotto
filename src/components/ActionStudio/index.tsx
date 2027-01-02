import { listen } from '@tauri-apps/api/event';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { open } from '@tauri-apps/plugin-dialog';
import { Ellipsis, Plus } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import appIcon from '../../../bergamotto-squircle.svg';
import { errorText, ipc } from '../../ipc';
import type { ActionDescriptor, AppSettings, ToolStatus } from '../../types/actions';
import { Presence } from '../motion';
import { JobDialog } from '../ProgressHud';
import { ActionList } from './ActionList';
import ActionPacks from './ActionPacks';
import { Segments } from './Controls';
import { Dialog, JsonDialog, NewActionDialog } from './Dialogs';
import Inspector from './Inspector';
import { adviseOn, dependencyKey, formatManifest, newAction, validateManifest } from './manifest';
import type { recipes } from './recipes';
import SettingsPanel from './SettingsPanel';
import { withCurrentScript } from './starterScripts';
import { WheelEditor } from './WheelEditor';

type OpenDialog = 'new' | 'jobs' | 'packs' | 'settings';
/** `saved` is the action on disk, or null while a new one is not there yet. `draft` holds the edits. */
type Editing = { saved: ActionDescriptor | null; draft: ActionDescriptor | null };

const autosaveDelay = 600;

function same(first: ActionDescriptor | null, second: ActionDescriptor | null) {
  return first === second || (!!first && !!second && formatManifest(first) === formatManifest(second));
}

function sameExceptOrder(first: ActionDescriptor, second: ActionDescriptor) {
  return same({ ...first, sortOrder: undefined }, { ...second, sortOrder: undefined });
}

export default function ActionStudio() {
  const [actions, setActions] = useState<ActionDescriptor[]>([]);
  const [diagnostics, setDiagnostics] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [editing, setEditing] = useState<Editing>({ saved: null, draft: null });
  const [editorVersion, setEditorVersion] = useState(0);
  const [fieldError, setFieldError] = useState('');
  const [saving, setSaving] = useState(false);
  const [failedDraft, setFailedDraft] = useState<ActionDescriptor | null>(null);
  const [view, setView] = useState<'wheel' | 'list'>('wheel');
  const [advanced, setAdvanced] = useState(false);
  const [dialog, setDialog] = useState<OpenDialog | null>(null);
  // The JSON editor saves over the revision it opened with, even if the action changes meanwhile.
  const [json, setJson] = useState<Editing | null>(null);
  const [blockedMove, setBlockedMove] = useState<{ go: () => void } | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [dropping, setDropping] = useState(false);
  const [settings, setSettings] = useState<AppSettings | null>(null);
  const [dragSupported, setDragSupported] = useState<boolean>();
  const [dependencies, setDependencies] = useState<Record<string, ToolStatus>>({});
  /** Counts the moments when a program may have been installed or removed. */
  const [toolChanges, setToolChanges] = useState(0);
  /** Names of the actions that still hold an older starter script. */
  const [outdated, setOutdated] = useState<string[]>([]);
  const [message, setMessage] = useState<{ text: string; error?: boolean; undo?: () => void } | null>(null);
  // Mirrors `editing`, so a save that finishes late sees the newest edits.
  const live = useRef(editing);
  const activeSave = useRef<Promise<unknown> | null>(null);
  const listRequest = useRef({ latest: 0, shown: 0 });
  const initialized = useRef(false);
  const menu = useRef<HTMLDivElement>(null);

  const { saved, draft } = editing;
  const dependencyInputs = settings && !loading ? dependencyKey(actions, settings) : null;
  const current = actions.find(action => action.id === saved?.id);
  const jsonCurrent = actions.find(action => action.id === json?.saved?.id) ?? null;
  const issues = draft ? validateManifest(draft) : [];
  const dirty = !same(draft, saved);
  // The file changed outside this window, in more than its place on the wheel, while edits are pending.
  const conflict = !saving && dirty && !!saved && (!current || !sameExceptOrder(current, saved));
  const problem = conflict ? '' : fieldError || (issues.length ? adviseOn(issues[0]) : '');
  // Shows edits on the wheel while they are typed.
  const shown = actions.map(action => (action.id === saved?.id && draft ? draft : action));
  const enabled = shown.filter(action => action.enabled);
  const position = enabled.findIndex(action => action.id === saved?.id);

  function put(next: Editing) {
    live.current = next;
    setEditing(next);
  }

  function report(error: unknown) {
    setMessage({ text: errorText(error), error: true });
  }

  async function refresh() {
    const request = ++listRequest.current.latest;
    const snapshot = await ipc.listActions();
    // Skip only answers older than the list on screen. Callers rely on the list holding what they just wrote.
    if (request > listRequest.current.shown) {
      listRequest.current.shown = request;
      // The same array means that nothing changed, such as after the file watcher reports our own save.
      setActions(shown => (JSON.stringify(shown) === JSON.stringify(snapshot.actions) ? shown : snapshot.actions));
      setDiagnostics(snapshot.diagnostics);
    }
    return snapshot.actions;
  }

  function show(action: ActionDescriptor | null) {
    initialized.current = true;
    put({ saved: action, draft: action });
    setFieldError('');
    setFailedDraft(null);
    setEditorVersion(version => version + 1);
  }

  /** Saves a renamed action without moving its slice. Actions without a stored place sort by name. */
  async function rename(action: ActionDescriptor, expected: ActionDescriptor) {
    await ipc.reorderActions((await refresh()).map(item => item.id));
    const placed = (await refresh()).find(item => item.id === action.id);
    if (!placed || !sameExceptOrder(placed, expected)) return ipc.saveAction(action, expected);
    return ipc.saveAction({ ...action, sortOrder: placed.sortOrder }, placed);
  }

  async function write(action: ActionDescriptor, expected: ActionDescriptor | null) {
    try {
      if (!expected) await ipc.createAction(action);
      else if (action.label !== expected.label && expected.sortOrder === undefined) await rename(action, expected);
      else await ipc.saveAction(action, expected);
    } catch (error) {
      await refresh().catch(() => {});
      throw error;
    }
    return (await refresh()).find(item => item.id === action.id) ?? action;
  }

  /** Saves pending edits. Resolves to false when they are not complete or the save failed. */
  async function save(): Promise<boolean> {
    while (activeSave.current) await activeSave.current;
    const { saved, draft } = live.current;
    if (!draft || same(draft, saved)) return true;
    if (fieldError || conflict || validateManifest(draft).length) return false;
    const work = write(draft, saved);
    activeSave.current = work.catch(() => {});
    setSaving(true);
    try {
      const written = await work;
      // Typing can continue while the file is written. Those edits now build on the written version.
      const latest = live.current.draft;
      put({ saved: written, draft: latest === draft || !latest ? written : { ...latest, sortOrder: written.sortOrder } });
      setFailedDraft(null);
    } catch (error) {
      setFailedDraft(draft);
      report(error);
      return false;
    } finally {
      activeSave.current = null;
      setSaving(false);
    }
    return save();
  }

  /** Saves, then moves on. Asks first when the current edits cannot be saved. */
  async function leave(go: () => void) {
    if (await save()) go();
    else setBlockedMove({ go });
  }

  function select(action: ActionDescriptor) {
    if (action.id !== live.current.saved?.id) void leave(() => show(action));
  }

  function start(recipe: typeof recipes[number]) {
    setDialog(null);
    void leave(() => {
      show(null);
      const sortOrder = 1 + Math.max(0, ...actions.map(action => action.sortOrder ?? 0));
      put({ saved: null, draft: { ...newAction(), ...recipe.create(), sortOrder } });
      if (recipe.advanced) setAdvanced(true);
      void save();
    });
  }

  async function run(operation: () => Promise<unknown>) {
    setMessage(null);
    try {
      await operation();
    } catch (error) {
      report(error);
    }
  }

  async function toggle(action: ActionDescriptor, next: boolean) {
    if (action.id === live.current.saved?.id && live.current.draft) {
      put({ ...live.current, draft: { ...live.current.draft, enabled: next } });
      await save();
      return;
    }
    await ipc.saveAction({ ...action, enabled: next }, action);
    await refresh();
  }

  async function reorder(ids: string[]) {
    await save();
    const latest = await refresh();
    const moved = ids.filter(id => latest.some(action => action.id === id));
    // Actions that are not on the wheel keep their places in the full list.
    let next = 0;
    await ipc.reorderActions(latest.map(action => (moved.includes(action.id) ? moved[next++] : action.id)));
    await refresh();
  }

  function moveSelected(delta: -1 | 1) {
    const ids = enabled.map(action => action.id);
    const [id] = ids.splice(position, 1);
    ids.splice((position + delta + enabled.length) % enabled.length, 0, id);
    return reorder(ids);
  }

  async function duplicate() {
    if (!await save() || !live.current.saved) return;
    const copy = await ipc.duplicateAction(live.current.saved.id);
    await refresh();
    show(copy);
  }

  async function remove() {
    while (activeSave.current) await activeSave.current;
    const { saved, draft } = live.current;
    const index = actions.findIndex(action => action.id === saved?.id);
    try {
      if (saved) await ipc.deleteAction(saved);
    } catch (error) {
      await refresh().catch(() => {});
      throw error;
    }
    const rest = await refresh();
    show(rest[Math.min(Math.max(index, 0), rest.length - 1)] ?? null);
    if (!saved) return;
    setMessage({
      text: `${draft?.label || saved.label} deleted`,
      undo: () => void run(async () => show(await write(saved, null))),
    });
  }

  async function updateScripts() {
    if (!await save()) return;
    for (const action of await refresh()) {
      const updated = await withCurrentScript(action);
      if (updated) await ipc.saveAction(updated, action);
    }
    await refresh();
    setMessage({ text: 'Scripts updated' });
  }

  async function editJson() {
    await save();
    setJson(live.current);
  }

  async function tryWheel() {
    if (!await save()) return;
    const files = await open({ multiple: true, title: 'Choose files to try on the wheel' });
    if (files?.length) await ipc.presentWheel(files);
  }

  useEffect(() => {
    let alive = true;
    let changed = false;
    void ipc.globalDragSupported().then(supported => {
      if (alive) setDragSupported(supported);
    }).catch(report);
    const hook = listen<AppSettings>('settings:changed', ({ payload }) => {
      changed = true;
      if (alive) setSettings(payload);
    });
    void hook.then(ipc.getSettings).then(settings => {
      if (alive && !changed) setSettings(settings);
    }).catch(report);
    const registry = listen('actions:updated', () => void refresh().catch(report));
    void registry.then(refresh).catch(report).finally(() => setLoading(false));
    const recheckTools = () => setToolChanges(count => count + 1);
    const tools = listen('tools:updated', recheckTools);
    void tools.catch(report);
    // Someone can install a program elsewhere and then come back.
    window.addEventListener('focus', recheckTools);
    const drops = getCurrentWindow().onDragDropEvent(({ payload }) => {
      setDropping(payload.type === 'enter' || payload.type === 'over');
      if (payload.type === 'drop') void ipc.presentWheel(payload.paths).catch(report);
    });
    void drops.catch(report);
    return () => {
      alive = false;
      window.removeEventListener('focus', recheckTools);
      for (const task of [registry, tools, drops, hook]) void task.then(unlisten => unlisten()).catch(() => {});
    };
  }, []);

  useEffect(() => {
    if (dependencyInputs === null) return;
    let active = true;
    void ipc.checkActionDependencies().then(results => {
      if (active) setDependencies(results);
    }).catch(error => { if (active) report(error); });
    return () => { active = false; };
  }, [dependencyInputs, toolChanges]);

  useEffect(() => {
    let active = true;
    void Promise.all(actions.map(withCurrentScript)).then(updates => {
      if (active) setOutdated(updates.flatMap(action => action?.label ?? []));
    }).catch(report);
    return () => { active = false; };
  }, [actions]);

  useEffect(() => {
    if (!initialized.current && actions[0]) show(actions.find(action => action.enabled) ?? actions[0]);
  }, [actions]);

  // Keep the editor in step with changes made elsewhere, such as reordering slices or editing the file.
  useEffect(() => {
    if (saving || !saved || same(current ?? null, saved)) return;
    if (!current) {
      if (!dirty) show(enabled[0] ?? actions[0] ?? null);
    } else if (!dirty) {
      put({ saved: current, draft: current });
      if (!sameExceptOrder(current, saved)) setEditorVersion(version => version + 1);
    } else if (draft && sameExceptOrder(current, saved)) {
      // Only the slice order moved, so pending edits still apply.
      put({ saved: current, draft: draft.sortOrder === saved.sortOrder ? { ...draft, sortOrder: current.sortOrder } : draft });
    }
  });

  useEffect(() => {
    if (!dirty || saving || conflict || problem || draft === failedDraft) return;
    const timer = setTimeout(() => void save(), autosaveDelay);
    return () => clearTimeout(timer);
  }, [draft, dirty, saving, conflict, problem, failedDraft]);

  useEffect(() => {
    if (!message) return;
    const timer = setTimeout(() => setMessage(null), message.undo || message.error ? 8000 : 3000);
    return () => clearTimeout(timer);
  }, [message]);

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') setMenuOpen(false);
      if (event.defaultPrevented || document.querySelector('dialog[open]') || !(event.metaKey || event.ctrlKey)) return;
      const key = event.key.toLowerCase();
      if (key !== 's' && key !== 'n') return;
      event.preventDefault();
      if (key === 's') void save();
      else setDialog('new');
    }
    function onPointerDown(event: PointerEvent) {
      if (!menu.current?.contains(event.target as Node)) setMenuOpen(false);
    }
    // The app can quit from the tray at any time, so do not wait for the delay when the window loses focus.
    function onBlur() {
      if (dirty && draft !== failedDraft) void save();
    }
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('blur', onBlur);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('blur', onBlur);
    };
  });

  function menuItem(label: string, choose: () => void, disabled = false) {
    return (
      <button type="button" disabled={disabled} onClick={() => {
        setMenuOpen(false);
        choose();
      }}>{label}</button>
    );
  }

  return (
    <main className="studio">
      <header className="toolbar">
        <div className="brand"><img src={appIcon} alt="" width={26} height={26} /><span>Bergamotto</span></div>
        <Segments label="View" value={view} options={[['wheel', 'Wheel'], ['list', 'List']]} onChange={setView} />
        <div className="toolbar-actions">
          <button type="button" className="icon-button" aria-label="New action" title="New action (Ctrl+N)"
            onClick={() => setDialog('new')}><Plus size={19} /></button>
          <div className="menu-anchor" ref={menu}>
            <button type="button" className="icon-button" aria-label="More" title="More" aria-expanded={menuOpen}
              onClick={() => setMenuOpen(!menuOpen)}><Ellipsis size={19} /></button>
            <Presence>
              {menuOpen && (
                <div className="menu">
                  {menuItem('Recent jobs', () => setDialog('jobs'))}
                  {menuItem('Import or export', () => void leave(() => setDialog('packs')))}
                  {menuItem('Open actions folder', () => void run(ipc.openActionsFolder))}
                  {menuItem('Settings', () => setDialog('settings'), !settings)}
                </div>
              )}
            </Presence>
          </div>
        </div>
      </header>

      <div className="studio-body">
        <section className="stage" aria-label={view === 'wheel' ? 'Wheel' : 'Actions'}>
          {diagnostics.length > 0 && (
            <details className="notice diagnostics">
              <summary>{diagnostics.length === 1 ? 'One action file has a problem' : `${diagnostics.length} action files have problems`}</summary>
              <ul>{diagnostics.map((diagnostic, index) => <li key={index}>{diagnostic}</li>)}</ul>
            </details>
          )}
          {outdated.length > 0 && (
            <div className="notice script-update" role="status">
              <span>A safer script is available for {outdated.join(', ')}. Your other settings stay the same.</span>
              <button type="button" className="button" onClick={() => void run(updateScripts)}>Update</button>
            </div>
          )}
          {loading ? <p className="list-empty">Loading actions</p> : view === 'wheel' ? (
            <WheelEditor
              actions={shown}
              selectedId={saved?.id}
              dropping={dropping}
              onSelect={select}
              onReorder={ids => run(() => reorder(ids))}
              onTry={() => void run(tryWheel)}
              onNew={() => setDialog('new')}
            />
          ) : (
            <ActionList
              actions={shown}
              selectedId={saved?.id}
              dependencies={dependencies}
              onSelect={select}
              onToggle={(action, next) => void run(() => toggle(action, next))}
            />
          )}
          <Presence>
            {message && (
              <div className={`toast ${message.error ? 'error' : ''}`} role={message.error ? 'alert' : 'status'}>
                <span>{message.text}</span>
                {message.undo && (
                  <button type="button" onClick={() => {
                    setMessage(null);
                    message.undo?.();
                  }}>Undo</button>
                )}
              </div>
            )}
          </Presence>
        </section>

        <aside className="inspector" aria-label="Selected action">
          {conflict && (
            <div className="notice" role="alert">
              <span>This action changed outside Bergamotto.</span>
              <button type="button" className="button" onClick={() => show(current ?? null)}>Reload</button>
            </div>
          )}
          {draft ? (
            <Inspector
              key={editorVersion}
              action={draft}
              actions={actions}
              isNew={!saved}
              position={position}
              total={enabled.length}
              advanced={advanced}
              problem={problem && `Not saved yet. ${problem}`}
              toolStatus={dependencies[draft.id]}
              update={next => put({ ...live.current, draft: next })}
              save={save}
              onAdvanced={setAdvanced}
              onFieldError={setFieldError}
              onMove={delta => void run(() => moveSelected(delta))}
              onEditStep={select}
              onEditJson={() => void editJson()}
              onDuplicate={() => void run(duplicate)}
              onDelete={() => void run(remove)}
            />
          ) : !loading && (
            <div className="inspector-empty">
              <p>Actions decide what happens to the files you drop on the wheel.</p>
              <button type="button" className="button primary" onClick={() => setDialog('new')}>New action</button>
            </div>
          )}
        </aside>
      </div>

      <Presence>
        {dialog === 'new' && <NewActionDialog onChoose={start} onClose={() => setDialog(null)} />}
      </Presence>
      <Presence>
        {json?.draft && (
          <JsonDialog
            action={json.draft}
            isNew={!json.saved}
            changed={!!json.saved && !same(jsonCurrent, json.saved)}
            current={jsonCurrent}
            onReload={() => setJson({ saved: jsonCurrent, draft: jsonCurrent })}
            onSave={async next => {
              while (activeSave.current) await activeSave.current;
              show(await write(next, json.saved));
            }}
            onClose={() => setJson(null)}
          />
        )}
      </Presence>
      <Presence>
        {dialog === 'jobs' && <JobDialog close={() => setDialog(null)} />}
      </Presence>
      <Presence>
        {dialog === 'packs' && (
          <ActionPacks
            selected={current}
            hasEnabled={enabled.length > 0}
            onImport={async ids => {
              const imported = (await refresh()).find(action => action.id === ids[0]);
              if (imported) show(imported);
            }}
            close={() => setDialog(null)}
          />
        )}
      </Presence>
      <Presence>
        {dialog === 'settings' && settings && (
          <SettingsPanel settings={settings} dragSupported={!!dragSupported} close={() => setDialog(null)} />
        )}
      </Presence>
      <Presence>
        {blockedMove && (
          <Dialog title="This action isn’t finished" className="small-sheet" onClose={() => setBlockedMove(null)}>
            <p>{problem || 'Your last changes could not be saved.'}</p>
            <div className="sheet-actions">
              <button type="button" className="button danger" onClick={() => {
                show(current ?? null);
                setBlockedMove(null);
                blockedMove.go();
              }}>Discard changes</button>
              <button type="button" className="button primary" onClick={() => setBlockedMove(null)}>Keep editing</button>
            </div>
          </Dialog>
        )}
      </Presence>
    </main>
  );
}
