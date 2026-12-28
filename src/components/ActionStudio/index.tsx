import { accentHex } from '../accent';
import { listen } from '@tauri-apps/api/event';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { open } from '@tauri-apps/plugin-dialog';
import {
  Activity,
  Aperture,
  Braces,
  Check,
  ChevronDown,
  CircleAlert,
  Copy,
  FolderOpen,
  Layers3,
  Package,
  Play,
  Plus,
  Save,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  Upload,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { errorText, ipc } from '../../ipc';
import { APP_VERSION, type ActionDescriptor, type AppSettings, type ToolStatus } from '../../types/actions';
import { ActionIcon } from '../ActionIcon';
import { JobDialog } from '../ProgressHud';
import ActionPacks from './ActionPacks';
import { fileDestination } from './output';
import { GuidedWizard } from './GuidedWizard';
import { formatManifest, inspectManifest, newAction, validateManifest } from './manifest';
import SettingsPanel from './SettingsPanel';
import VisualEditor from './VisualEditor';
import { WheelCustomizer } from './WheelCustomizer';

type Tab = 'guided' | 'visual' | 'json';
type ViewMode = 'editor' | 'wheel';

export default function ActionStudio() {
  const [actions, setActions] = useState<ActionDescriptor[]>([]);
  const [diagnostics, setDiagnostics] = useState<string[]>([]);
  const [saved, setSaved] = useState<ActionDescriptor | null>(null);
  const [draft, setDraft] = useState<ActionDescriptor | null>(null);
  const [raw, setRaw] = useState('');
  const [tab, setTab] = useState<Tab>('guided');
  const [viewMode, setViewMode] = useState<ViewMode>('editor');
  const [editorVersion, setEditorVersion] = useState(0);
  const [fieldError, setFieldError] = useState('');
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [notice, setNotice] = useState<{ message: string; error?: boolean } | null>(null);
  const [dragging, setDragging] = useState(false);
  const [settings, setSettings] = useState<AppSettings | null>(null);
  const [showSettings, setShowSettings] = useState(false);
  const [showPacks, setShowPacks] = useState(false);
  const [showJobs, setShowJobs] = useState(false);
  const [dependencies, setDependencies] = useState<Record<string, ToolStatus>>({});
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [pendingSelect, setPendingSelect] = useState<{ action: ActionDescriptor; existing: boolean } | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const deleteDialog = useRef<HTMLDialogElement>(null);
  const unsavedDialog = useRef<HTMLDialogElement>(null);
  const moreMenuRef = useRef<HTMLDetailsElement>(null);
  const listRevision = useRef(0);
  const blankDraft = useRef('');
  const [dragSupported, setDragSupported] = useState<boolean>();
  const initialized = useRef(false);
  const scrollArea = useRef<HTMLDivElement>(null);
  const savedId = saved?.id;
  const current = actions.find(action => action.id === savedId);
  const json = tab === 'json' ? inspectManifest(raw) : null;
  const candidate = json ? json.action : draft;
  const issues = json ? json.issues : draft ? validateManifest(draft) : [];
  const idChanged = Boolean(candidate && savedId && candidate.id !== savedId);
  const dirty = !!draft && (!!fieldError || !saved || (tab === 'json' ? raw !== formatManifest(saved) : formatManifest(draft) !== formatManifest(saved)));
  const conflict = Boolean(saved && (!current || formatManifest(current) !== formatManifest(saved)));
  const canShowVisual = !!json?.action || (!!draft && raw === formatManifest(draft));

  function report(error: unknown) {
    setNotice({ message: errorText(error), error: true });
  }

  async function refresh() {
    const request = ++listRevision.current;
    const snapshot = await ipc.listActions();
    if (request === listRevision.current) {
      setActions(snapshot.actions);
      setDiagnostics(snapshot.diagnostics);
    }
    return snapshot.actions;
  }

  function selectNow(action: ActionDescriptor, existing = true) {
    initialized.current = true;
    blankDraft.current = existing ? '' : formatManifest(action);
    setSaved(existing ? action : null);
    setDraft(action);
    setRaw(formatManifest(action));
    setTab(existing ? 'visual' : 'guided');
    setFieldError('');
    setEditorVersion(version => version + 1);
    setNotice(null);
    setConfirmDelete(false);
    setPendingSelect(null);
    scrollArea.current?.scrollTo(0, 0);
  }

  function select(action: ActionDescriptor, existing = true) {
    if (dirty) {
      setPendingSelect({ action, existing });
      return;
    }
    selectNow(action, existing);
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
    const drops = getCurrentWindow().onDragDropEvent(({ payload }) => {
      setDragging(payload.type === 'enter' || payload.type === 'over');
      if (payload.type === 'drop') void ipc.presentWheel(payload.paths).catch(report);
    });
    void drops.catch(report);
    return () => {
      alive = false;
      for (const task of [registry, drops, hook]) void task.then(unlisten => unlisten()).catch(() => {});
    };
  }, []);

  function refreshDependencies() {
    void ipc.checkActionDependencies().then(setDependencies).catch(report);
  }

  useEffect(() => {
    let active = true;
    void ipc.checkActionDependencies().then(results => {
      if (active) setDependencies(results);
    }).catch(error => { if (active) report(error); });
    return () => { active = false; };
  }, [actions, settings]);

  useEffect(() => {
    if (!initialized.current && actions[0]) {
      selectNow(actions[0]);
    }
  }, [actions]);

  // Keep the editor in step with changes made elsewhere, such as reordering slices or editing the file.
  useEffect(() => {
    if (!conflict || busy || !saved || !current) return;
    const withoutOrder = (action: ActionDescriptor) => formatManifest({ ...action, sortOrder: undefined });
    if (!dirty && !fieldError) {
      setSaved(current);
      setDraft(current);
      setRaw(formatManifest(current));
      if (withoutOrder(current) !== withoutOrder(saved)) setEditorVersion(version => version + 1);
    } else if (candidate && withoutOrder(current) === withoutOrder(saved)) {
      // Only the slice order moved, so unsaved edits still apply.
      const next = candidate.sortOrder === saved.sortOrder ? { ...candidate, sortOrder: current.sortOrder } : candidate;
      setSaved(current);
      setDraft(next);
      setRaw(formatManifest(next));
    }
  });

  useEffect(() => {
    if (confirmDelete) deleteDialog.current?.showModal();
    else if (deleteDialog.current?.open) deleteDialog.current.close();
  }, [confirmDelete]);

  useEffect(() => {
    if (pendingSelect) unsavedDialog.current?.showModal();
    else if (unsavedDialog.current?.open) unsavedDialog.current.close();
  }, [pendingSelect]);

  function editDraft(action: ActionDescriptor) {
    setNotice(null);
    setDraft(action);
  }

  function changeTab(next: Tab) {
    if (next === tab || fieldError) return;
    if (next === 'json' && draft) {
      setRaw(formatManifest(draft));
    } else if ((next === 'visual' || next === 'guided') && tab === 'json' && json?.action) {
      setDraft(json.action);
      setRaw(formatManifest(json.action));
    }
    setTab(next);
  }

  async function task<T>(operation: () => Promise<T>): Promise<T | undefined> {
    setBusy(true);
    setNotice(null);
    try {
      return await operation();
    } catch (error) {
      report(error);
    } finally {
      setBusy(false);
    }
  }

  async function persist(action: ActionDescriptor, expected: ActionDescriptor | null) {
    try {
      await (expected ? ipc.saveAction(action, expected) : ipc.createAction(action));
    } catch (error) {
      await refresh().catch(() => {});
      throw error;
    }
    return (await refresh()).find(current => current.id === action.id) ?? action;
  }

  async function save(): Promise<boolean> {
    if (!candidate || issues.length || idChanged || conflict || fieldError) return false;
    const updated = await persist(candidate, saved);
    setSaved(updated);
    setDraft(updated);
    setRaw(formatManifest(updated));
    setNotice({ message: 'Action saved' });
    return true;
  }

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.defaultPrevented || document.querySelector('dialog[open]')) return;
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 's') {
        if (viewMode !== 'editor' || !dirty || busy || issues.length || idChanged || conflict || fieldError || !candidate) return;
        event.preventDefault();
        void task(save);
      } else if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'n') {
        if (busy) return;
        event.preventDefault();
        select(newAction(), false);
      }
    }
    function onPointerDown(event: PointerEvent) {
      if (moreMenuRef.current?.open && !moreMenuRef.current.contains(event.target as Node)) {
        moreMenuRef.current.open = false;
      }
    }
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('pointerdown', onPointerDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('pointerdown', onPointerDown);
    };
  });

  async function toggle() {
    if (!draft) return;
    if (!saved || dirty) {
      const next = { ...(candidate ?? draft), enabled: !(candidate ?? draft).enabled };
      if (tab === 'json') setRaw(formatManifest(next));
      else setDraft(next);
      return;
    }
    const next = { ...saved, enabled: !saved.enabled };
    const updated = await persist(next, saved);
    setSaved(updated);
    setDraft(updated);
    setRaw(formatManifest(updated));
    setNotice({ message: updated.enabled ? 'Action enabled' : 'Action disabled' });
  }

  async function duplicate() {
    if (!savedId) return;
    const copy = await ipc.duplicateAction(savedId);
    await refresh();
    selectNow(copy);
    setNotice({ message: 'Action duplicated' });
  }

  async function remove() {
    if (!savedId) return;
    await ipc.deleteAction(savedId);
    const remaining = await refresh();
    if (remaining[0]) selectNow(remaining[0]);
    else {
      setFieldError('');
      setDraft(null);
      setSaved(null);
    }
    setConfirmDelete(false);
    setNotice({ message: 'Action deleted' });
  }

  async function testOnWheel() {
    const paths = await open({ multiple: true, title: 'Choose files for the radial wheel' });
    if (paths?.length) await ipc.presentWheel(paths);
  }

  async function showImported(ids: string[]) {
    const imported = (await refresh()).find(action => action.id === ids[0]);
    if (imported && !dirty) selectNow(imported);
  }

  const enabled = actions.filter(action => action.enabled).length;
  const blocked = issues.length > 0 || Boolean(fieldError) || idChanged || conflict;
  const visibleAction = candidate ?? draft;
  const destination = visibleAction && fileDestination(visibleAction);
  const normalizedQuery = searchQuery.trim().toLowerCase();
  const extensionQuery = normalizedQuery.replace(/^\./, '');
  const filteredActions = normalizedQuery
    ? actions.filter(action =>
        action.label.toLowerCase().includes(normalizedQuery)
        || action.id.toLowerCase().includes(normalizedQuery)
        || (extensionQuery && action.matching.extensions.some(ext => ext.toLowerCase().includes(extensionQuery))),
      )
    : actions;

  return (
    <main className="studio">
      <header className="studio-header">
        <div className="brand">
          <span className="brand-mark"><Aperture size={25} strokeWidth={1.7} /></span>
          <span>Bergamotto</span>
          <span className="version-badge">v{APP_VERSION}</span>
        </div>
        <div className="top-actions">
          <button
            className={`button ${viewMode === 'wheel' ? 'accent' : 'secondary'}`}
            type="button"
            aria-label={viewMode === 'wheel' ? 'Action Editor' : 'Wheel Customizer'}
            disabled={!!fieldError}
            title={fieldError || undefined}
            onClick={() => setViewMode(v => v === 'wheel' ? 'editor' : 'wheel')}
          >
            <Aperture size={16} />
            <span className="header-action-label">{viewMode === 'wheel' ? 'Action Editor' : 'Wheel Customizer'}</span>
          </button>
          <button
            className="button secondary"
            type="button"
            role="switch"
            aria-label={`${settings?.modifierKey ?? 'Shift'}+Drag Trigger`}
            aria-checked={!!dragSupported && !!settings?.globalHookEnabled}
            title={dragSupported === false ? 'Global drag is unavailable on Wayland. Drop files into Studio instead.' : undefined}
            disabled={!settings || !dragSupported}
            onClick={() => void ipc.toggleGlobalDrag().catch(report)}
          >
            {dragSupported === false ? 'Drag unavailable on Wayland'
              : `${settings?.modifierKey ?? 'Shift'}+Drag: ${settings && dragSupported ? (settings.globalHookEnabled ? 'On' : 'Off') : '…'}`}
          </button>
          <button
            className="button secondary"
            type="button"
            aria-label="Settings"
            title="Settings & Hotkeys"
            disabled={!settings}
            onClick={() => setShowSettings(true)}
          >
            <SlidersHorizontal size={16} />
            <span>Settings</span>
          </button>
          <details ref={moreMenuRef} className="header-menu">
            <summary className="button secondary">
              <span>Library</span>
              <ChevronDown size={14} />
            </summary>
            <div className="header-menu-panel" role="menu">
              <button
                type="button"
                role="menuitem"
                disabled={busy}
                onClick={() => {
                  if (moreMenuRef.current) moreMenuRef.current.open = false;
                  setShowPacks(true);
                }}
              >
                <Package size={15} /> Action Packs
              </button>
              <button
                type="button"
                role="menuitem"
                disabled={busy}
                onClick={() => {
                  if (moreMenuRef.current) moreMenuRef.current.open = false;
                  void task(ipc.openActionsFolder);
                }}
              >
                <FolderOpen size={15} /> Open Actions Folder
              </button>
            </div>
          </details>
          <button type="button" className="button secondary" onClick={() => setShowJobs(true)}>
            <Activity size={15} /> Jobs
          </button>
          <button className="button accent" aria-label="Test on Wheel" title="Test on Wheel" onClick={() => void task(testOnWheel)} disabled={busy}>
            <Play size={15} />
            <span>Test on Wheel</span>
          </button>
        </div>
      </header>

      {viewMode === 'wheel' ? (
        <WheelCustomizer
          actions={actions}
          selectedAction={current ?? draft}
          onSelectAction={action => select(action)}
          onEditAction={action => {
            select(action);
            setViewMode('editor');
          }}
          onAddSlice={presetExts => {
            select(newAction(presetExts), false);
            setViewMode('editor');
          }}
          onReorder={async orderedIds => {
            await ipc.reorderActions(orderedIds);
            await refresh();
          }}
        />
      ) : (
        <div className="studio-layout">
          <aside className="sidebar" aria-label="Actions">
            <div className="sidebar-heading">
              <div>
                <h2>Actions</h2>
                <p>{actions.length} total · {enabled} enabled</p>
              </div>
              <button
                type="button"
                aria-label="New action"
                title="New action"
                className="icon-button add-action"
                disabled={busy}
                onClick={() => select(newAction(), false)}
              >
                <Plus size={20} />
              </button>
            </div>
            <div className="sidebar-search">
              <input
                type="search"
                aria-label="Filter actions"
                placeholder="Search actions or .ext…"
                value={searchQuery}
                onChange={event => setSearchQuery(event.target.value)}
              />
            </div>
            <nav className="action-list" aria-label="Action library">
              {diagnostics.length > 0 && (
                <details className="manifest-diagnostics">
                  <summary>{diagnostics.length} manifest {diagnostics.length === 1 ? 'issue' : 'issues'}</summary>
                  <ul>{diagnostics.map((diagnostic, index) => <li key={index}>{diagnostic}</li>)}</ul>
                </details>
              )}
              {!savedId && draft && (
                <div className="action-row selected">
                  <span className="list-icon"><Plus size={17} /></span>
                  <span className="row-copy"><strong>New action</strong><small>Unsaved</small></span>
                </div>
              )}
              {filteredActions.map(action => (
                <button
                  key={action.id}
                  type="button"
                  className={`action-row ${savedId === action.id ? 'selected' : ''}`}
                  aria-current={savedId === action.id ? 'true' : undefined}
                  disabled={busy}
                  onClick={() => select(action)}
                >
                  <span
                    className="list-icon"
                    style={accentHex(action.accentColor) ? { borderLeft: `3px solid ${accentHex(action.accentColor)}` } : undefined}
                  >
                    <ActionIcon icon={action.icon} type={action.executor.type} />
                  </span>
                  <span className="row-copy">
                    <strong>{action.label}</strong>
                    <small>
                      {action.executor.type}
                      {dependencies[action.id] && (
                        <span
                          className={dependencies[action.id].path ? 'tool-detected' : 'tool-missing'}
                          title={dependencies[action.id].path ?? dependencies[action.id].message ?? undefined}
                        >
                          {' · '}{dependencies[action.id].tool} {dependencies[action.id].path ? 'found' : 'missing'}
                        </span>
                      )}
                    </small>
                  </span>
                  <span className={`enabled-dot ${action.enabled ? 'on' : ''}`} aria-label={action.enabled ? 'Enabled' : 'Disabled'} />
                </button>
              ))}
              {!filteredActions.length && (!draft || normalizedQuery) && (
                <p className="sidebar-empty">
                  {loading ? 'Loading actions…' : normalizedQuery ? 'No matching actions' : 'No saved actions'}
                </p>
              )}
            </nav>
            <div className={`drop-target ${dragging ? 'dragging' : ''}`}>
              <Upload size={17} />
              <div><strong>Drop sample files</strong><span>Open the radial wheel with your selection.</span></div>
            </div>
          </aside>

          <section className="editor" aria-label="Action editor">
            <div className="editor-header">
              <div className="editor-heading">
                <div>
                  <h1>{visibleAction?.label?.trim() || (draft ? 'New action' : 'Action Studio')}</h1>
                  {destination?.overwrite ? (
                    <p className="overwrite-warning">This action replaces {destination.original}.</p>
                  ) : (
                    <p>
                      {visibleAction
                        ? `Action Studio · ${visibleAction.executor.type}${visibleAction.description ? ` — ${visibleAction.description}` : ''}`
                        : 'Configure the actions on your radial wheel.'}
                    </p>
                  )}
                </div>
                {visibleAction && (
                  <button
                    className="enabled-switch"
                    type="button"
                    role="switch"
                    aria-checked={visibleAction.enabled}
                    disabled={busy || conflict || (tab === 'json' && !candidate)}
                    aria-label="Action enabled"
                    onClick={() => void task(toggle)}
                  >
                    <span className={visibleAction.enabled ? 'on' : ''} />
                    {visibleAction.enabled ? 'Enabled' : 'Disabled'}
                  </button>
                )}
              </div>

              {draft && (
                <div className="tab-bar">
                  <div className="tabs" aria-label="Editor mode">
                    <button
                      type="button"
                      className={tab === 'guided' ? 'selected' : ''}
                      aria-pressed={tab === 'guided'}
                      disabled={busy || !!fieldError || (tab === 'json' && !canShowVisual)}
                      title={fieldError || (tab === 'json' && !canShowVisual ? 'Fix JSON syntax or validation issues before switching' : undefined)}
                      onClick={() => changeTab('guided')}
                    >
                      <Sparkles size={15} /> Guided Mode
                    </button>
                    <button
                      type="button"
                      className={tab === 'visual' ? 'selected' : ''}
                      aria-pressed={tab === 'visual'}
                      disabled={busy || !!fieldError || (tab === 'json' && !canShowVisual)}
                      title={fieldError || (tab === 'json' && !canShowVisual ? 'Fix JSON syntax or validation issues before switching' : undefined)}
                      onClick={() => changeTab('visual')}
                    >
                      <SlidersHorizontal size={15} /> Advanced Form
                    </button>
                    <button
                      type="button"
                      className={tab === 'json' ? 'selected' : ''}
                      aria-pressed={tab === 'json'}
                      disabled={busy || Boolean(fieldError)}
                      title={fieldError || undefined}
                      onClick={() => changeTab('json')}
                    >
                      <Braces size={15} /> JSON Inspector
                    </button>
                  </div>
                  <div className="editor-tools">
                    <button
                      type="button"
                      className="icon-button"
                      aria-label="Duplicate saved action"
                      title="Duplicate saved action"
                      disabled={!saved || busy || dirty}
                      onClick={() => void task(duplicate)}
                    >
                      <Copy size={17} />
                    </button>
                    <button
                      type="button"
                      className="icon-button danger"
                      aria-label="Delete action"
                      title="Delete action"
                      disabled={!saved || busy || conflict}
                      onClick={() => setConfirmDelete(true)}
                    >
                      <Trash2 size={17} />
                    </button>
                  </div>
                </div>
              )}
            </div>

            <div className="editor-content" ref={scrollArea}>
              {conflict && (
                <div className="editor-alert" role="alert">
                  <CircleAlert size={17} />
                  <span>The saved manifest changed on disk.</span>
                  <button className="button secondary" onClick={() => (current ? select(current) : draft ? select(draft, false) : undefined)}>
                    Reload
                  </button>
                </div>
              )}

              {draft ? (
                tab === 'guided' ? (
                  <fieldset className="editor-form" disabled={busy}>
                    <GuidedWizard
                      key={editorVersion}
                      hasCustomWork={!!saved || formatManifest(draft) !== blankDraft.current}
                      action={draft}
                      actions={actions}
                      update={editDraft}
                      canSave={dirty && !blocked}
                      issues={issues}
                      busy={busy}
                      onSave={() => void task(save)}
                      onEditStep={action => select(action)}
                    />
                  </fieldset>
                ) : tab === 'visual' ? (
                  <fieldset className="editor-form" disabled={busy}>
                    <VisualEditor
                      key={editorVersion}
                      action={draft}
                      actions={actions}
                      isNew={!saved}
                      isDirty={dirty}
                      canSave={dirty && !blocked}
                      fieldError={fieldError}
                      onFieldError={setFieldError}
                      update={editDraft}
                      onSave={async () => Boolean(await task(save))}
                      onEditStep={action => select(action)}
                      onDependenciesRefresh={refreshDependencies}
                      toolStatus={dependencies[draft.id]}
                    />
                  </fieldset>
                ) : (
                  <div className="json-editor">
                    <label className="field">
                      <span>Action manifest</span>
                      <textarea
                        className="mono"
                        spellCheck={false}
                        disabled={busy}
                        value={raw}
                        onChange={event => { setNotice(null); setRaw(event.target.value); }}
                      />
                    </label>
                    <div aria-live="polite" className={`schema-status ${blocked ? 'invalid' : ''}`}>
                      {blocked ? <CircleAlert size={16} /> : <Check size={16} />}
                      <div>
                        {idChanged && <p>Keep the saved action ID to update this manifest.</p>}
                        {issues.length ? issues.map(issue => <p key={issue}>{issue}</p>) : !blocked ? <p>Manifest is valid</p> : null}
                      </div>
                    </div>
                  </div>
                )
              ) : (
                <div className="studio-empty">
                  <Layers3 size={30} />
                  <h2>{loading ? 'Loading actions…' : 'Create your first action'}</h2>
                  {!loading && (
                    <button className="button accent" onClick={() => select(newAction(), false)}>
                      <Plus size={17} /> New action
                    </button>
                  )}
                </div>
              )}
            </div>

            <footer className="editor-footer">
              <div className="footer-left">
                <span className="version-badge">v{APP_VERSION}</span>
                <div className={`save-status ${notice?.error || (dirty && blocked) ? 'invalid' : ''}`} aria-live="polite">
                  {notice?.error ? notice.message : fieldError || (dirty
                    ? issues[0] || 'Unsaved changes'
                    : notice?.message ?? (draft ? 'All changes saved' : ''))}
                </div>
              </div>
              {draft && (
                <div className="footer-buttons">
                  {dirty && (
                    <button
                      type="button"
                      className="button secondary"
                      disabled={busy}
                      onClick={() => {
                        if (saved) select(current ?? saved);
                        else {
                          setFieldError('');
                          setDraft(null);
                          setNotice(null);
                        }
                      }}
                    >
                      Discard changes
                    </button>
                  )}
                  <button
                    type="button"
                    className="button accent"
                    disabled={!dirty || busy || blocked}
                    onClick={() => void task(save)}
                  >
                    <Save size={16} /> Save action
                  </button>
                </div>
              )}
            </footer>
          </section>
        </div>
      )}

      {showSettings && settings && <SettingsPanel settings={settings} close={() => setShowSettings(false)} />}
      {showPacks && <ActionPacks selected={current} hasEnabled={enabled > 0} onImport={showImported} close={() => setShowPacks(false)} />}
      {showJobs && <JobDialog close={() => setShowJobs(false)} />}
      <dialog
        ref={deleteDialog}
        className="confirm-dialog"
        role="alertdialog"
        aria-labelledby="delete-title"
        onCancel={event => {
          event.preventDefault();
          if (!busy) setConfirmDelete(false);
        }}
      >
        <h2 id="delete-title">Delete action?</h2>
        <p>The manifest for {saved?.label} will be removed from your actions folder.</p>
        <div>
          <button type="button" className="button secondary" onClick={() => setConfirmDelete(false)}>Keep action</button>
          <button type="button" className="button destructive" disabled={busy} onClick={() => void task(remove)}><Trash2 size={16} /> Delete action</button>
        </div>
      </dialog>
      <dialog
        ref={unsavedDialog}
        className="confirm-dialog"
        role="alertdialog"
        aria-labelledby="unsaved-title"
        onCancel={event => {
          event.preventDefault();
          if (!busy) setPendingSelect(null);
        }}
      >
        <h2 id="unsaved-title">Unsaved changes</h2>
        <p>Save your edits to {saved?.label || draft?.label || 'this action'} before switching?</p>
        <div>
          <button type="button" className="button secondary" onClick={() => setPendingSelect(null)}>Keep editing</button>
          <button
            type="button"
            className="button secondary"
            onClick={() => {
              if (pendingSelect) selectNow(pendingSelect.action, pendingSelect.existing);
            }}
          >
            Discard
          </button>
          <button
            type="button"
            className="button accent"
            disabled={busy || blocked}
            onClick={() => {
              const target = pendingSelect;
              void task(async () => {
                if (await save() && target) selectNow(target.action, target.existing);
              });
            }}
          >
            Save &amp; switch
          </button>
        </div>
      </dialog>
    </main>
  );
}
