import { Check, Copy, Download, FileText, FolderPlus, Keyboard, Power, RefreshCw, Trash2, Wrench } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { errorText, ipc } from '../../ipc';
import type { AppSettings, FileManagerMenuStatus, ManagedToolInfo, ModifierKey } from '../../types/actions';
import ToolConsentDialog from '../ToolConsentDialog';
import { Field } from './Fields';

type SettingsTab = 'triggers' | 'paths' | 'tools';

export default function SettingsPanel({ settings, close }: { settings: AppSettings; close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const recorderRef = useRef<HTMLDivElement>(null);
  const nextRowId = useRef(0);
  const [activeTab, setActiveTab] = useState<SettingsTab>('triggers');
  const [modifierKey, setModifierKey] = useState<ModifierKey>(settings.modifierKey);
  const [globalShortcut, setGlobalShortcut] = useState(settings.globalShortcut || 'Alt+Shift+Space');
  const [isRecording, setIsRecording] = useState(false);
  const [shortcutStatus, setShortcutStatus] = useState<'idle' | 'valid' | 'conflict' | 'checking'>('idle');
  const [shortcutMessage, setShortcutMessage] = useState('');
  const [copiedHint, setCopiedHint] = useState(false);
  const [launchAtStartup, setLaunchAtStartup] = useState(Boolean(settings.launchAtStartup));
  const [launchSilently, setLaunchSilently] = useState(Boolean(settings.launchSilently));

  const [paths, setPaths] = useState(settings.customPaths.join('\n'));
  const [overrides, setOverrides] = useState(() =>
    Object.entries(settings.toolOverrides).map(([tool, path]) => ({ id: ++nextRowId.current, tool, path })),
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [managedTools, setManagedTools] = useState<ManagedToolInfo[]>([]);
  const [fileMenuStatus, setFileMenuStatus] = useState<FileManagerMenuStatus | null>(null);
  const [activeConsentTool, setActiveConsentTool] = useState<string | null>(null);
  const [confirmUninstall, setConfirmUninstall] = useState<string | null>(null);
  const [copiedCmd, setCopiedCmd] = useState<string | null>(null);

  async function loadManagedTools() {
    try {
      const list = await ipc.getManagedToolsStatus();
      setManagedTools(list);
    } catch {
      // ignore
    }
  }

  useEffect(() => {
    dialog.current?.showModal();
    void loadManagedTools();
    void ipc.getFileManagerMenuStatus().then(setFileMenuStatus).catch(() => {});
  }, []);

  async function toggleFileManagerMenu(enabled: boolean) {
    setBusy(true);
    setError('');
    try {
      setFileMenuStatus(await ipc.setFileManagerMenuEnabled(enabled));
    } catch (reason) {
      setError(errorText(reason));
    } finally {
      setBusy(false);
    }
  }

  useEffect(() => {
    if (isRecording) recorderRef.current?.focus();
  }, [isRecording]);

  async function handleUninstall(toolId: string) {
    setBusy(true);
    setConfirmUninstall(null);
    try {
      await ipc.uninstallManagedTool(toolId);
      await loadManagedTools();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  async function copyToolCmd(toolId: string, cmd: string) {
    try {
      await navigator.clipboard.writeText(cmd);
      setCopiedCmd(toolId);
      setTimeout(() => setCopiedCmd(null), 2000);
    } catch {
      // ignore
    }
  }

  async function checkShortcut(candidate: string) {
    if (!candidate.trim()) {
      setShortcutStatus('idle');
      setShortcutMessage('');
      return;
    }
    setShortcutStatus('checking');
    setShortcutMessage('Checking with operating system for conflicts...');
    try {
      await ipc.testGlobalShortcut(candidate);
      setShortcutStatus('valid');
      setShortcutMessage('Shortcut available. Save settings to activate it.');
    } catch (reason) {
      setShortcutStatus('conflict');
      setShortcutMessage(errorText(reason));
    }
  }

  function handleKeyDown(event: React.KeyboardEvent) {
    if (!isRecording) return;
    event.preventDefault();
    event.stopPropagation();

    if (event.key === 'Escape') {
      setIsRecording(false);
      return;
    }

    const modifiers: string[] = [];
    if (event.ctrlKey) modifiers.push('Ctrl');
    if (event.altKey) modifiers.push('Alt');
    if (event.shiftKey) modifiers.push('Shift');
    if (event.metaKey) modifiers.push('Super');

    if (['Control', 'Alt', 'Shift', 'Meta'].includes(event.key)) {
      return;
    }

    let mainKey = event.key;
    if (event.code === 'Space' || event.key === ' ') {
      mainKey = 'Space';
    } else if (event.code.startsWith('Key')) {
      mainKey = event.code.slice(3).toUpperCase();
    } else if (event.code.startsWith('Digit')) {
      mainKey = event.code.slice(5);
    } else if (event.key.length === 1) {
      mainKey = event.key.toUpperCase();
    }

    if (modifiers.length === 0) {
      modifiers.push('Alt');
    }

    const combination = [...modifiers, mainKey].join('+');
    setGlobalShortcut(combination);
    setIsRecording(false);
    void checkShortcut(combination);
  }

  async function copyCliHint() {
    try {
      await navigator.clipboard.writeText('bergamot --radial-clipboard');
      setCopiedHint(true);
      setTimeout(() => setCopiedHint(false), 2000);
    } catch {
      // ignore
    }
  }

  async function openThirdPartyLicenses() {
    setError('');
    try {
      await ipc.openThirdPartyLicenses();
    } catch (reason) {
      setError(errorText(reason));
    }
  }

  async function save() {
    setBusy(true);
    setError('');
    try {
      const entries = overrides.map(({ tool, path }) => [tool.trim(), path.trim()] as const);
      const toolOverrides = Object.fromEntries(entries);
      if (Object.keys(toolOverrides).length !== entries.length) throw new Error('Use one override per tool.');
      await ipc.saveSettings({
        ...settings,
        modifierKey,
        globalShortcut,
        customPaths: paths.split('\n').map(path => path.trim()).filter(Boolean),
        toolOverrides,
        launchAtStartup,
        launchSilently,
      });
      close();
    } catch (reason) {
      setError(errorText(reason));
    } finally {
      setBusy(false);
    }
  }

  return (
    <dialog
      ref={dialog}
      className="studio-dialog"
      aria-labelledby="settings-title"
      onCancel={event => {
        event.preventDefault();
        if (!busy) close();
      }}
    >
      <form
        onSubmit={event => {
          event.preventDefault();
          void save();
        }}
      >
        <h2 id="settings-title">Settings &amp; Hotkeys</h2>
        <div className="settings-tabs" role="tablist" aria-label="Settings categories">
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'triggers'}
            className={activeTab === 'triggers' ? 'selected' : ''}
            onClick={() => setActiveTab('triggers')}
          >
            Triggers &amp; Startup
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'paths'}
            className={activeTab === 'paths' ? 'selected' : ''}
            onClick={() => setActiveTab('paths')}
          >
            Paths &amp; Overrides
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'tools'}
            className={activeTab === 'tools' ? 'selected' : ''}
            onClick={() => setActiveTab('tools')}
          >
            Tools &amp; Licenses
          </button>
        </div>
        <fieldset disabled={busy}>
          {activeTab === 'triggers' && (
            <>
              <div className="settings-section">
                <h3 className="settings-subtitle">
                  <Keyboard size={18} /> Global Activation Shortcut (Wayland &amp; Desktop)
                </h3>
                <p className="field-hint">
                  Press this keyboard combination from anywhere to open the radial wheel with your current selection or clipboard files.
                </p>

                <div
                  ref={recorderRef}
                  className={`shortcut-recorder-box ${isRecording ? 'recording' : ''}`}
                  tabIndex={isRecording ? -1 : undefined}
                  onKeyDown={handleKeyDown}
                >
                  <div className="shortcut-keys-display">
                    {isRecording ? (
                      <span className="recording-prompt">
                        <span className="recording-dot" /> Press combination on your keyboard (e.g. Alt + Shift + Space)...
                      </span>
                    ) : (
                      globalShortcut.split('+').map((key, i) => (
                        <span key={i} className="kbd-wrap">
                          {i > 0 && <span className="kbd-plus">+</span>}
                          <kbd className="key-badge">{key}</kbd>
                        </span>
                      ))
                    )}
                  </div>

                  <div className="recorder-actions">
                    {isRecording ? (
                      <button
                        type="button"
                        className="button secondary sm"
                        onClick={() => setIsRecording(false)}
                      >
                        Cancel (Esc)
                      </button>
                    ) : (
                      <button
                        type="button"
                        className="button accent sm"
                        onClick={() => {
                          setIsRecording(true);
                          setShortcutStatus('idle');
                          setShortcutMessage('');
                        }}
                      >
                        Change Shortcut
                      </button>
                    )}
                  </div>
                </div>

                {shortcutStatus !== 'idle' && (
                  <div className={`shortcut-status-banner ${shortcutStatus}`}>
                    {shortcutMessage}
                  </div>
                )}

                <div className="wayland-tip-box">
                  <div className="tip-header">
                    <strong>Wayland Integration:</strong>
                    <span>Copy any file in your file manager (<kbd>Ctrl+C</kbd>), then press your shortcut to open the wheel.</span>
                  </div>
                  <div className="tip-cli">
                    <code>bergamot --radial-clipboard</code>
                    <button
                      type="button"
                      className="button secondary sm icon-text"
                      onClick={copyCliHint}
                      title="Copy command for KDE/Hyprland shortcut binding"
                    >
                      {copiedHint ? <Check size={14} /> : <Copy size={14} />}
                      {copiedHint ? 'Copied!' : 'Copy CLI Command'}
                    </button>
                  </div>
                </div>
              </div>

              <Field
                label="X11 / Windows / macOS Drag Modifier"
                hint="Modifier to hold while dragging files in OS file manager (X11, macOS, Windows)."
              >
                <select value={modifierKey} onChange={event => setModifierKey(event.target.value as ModifierKey)}>
                  <option value="Shift">Shift</option>
                  <option value="Ctrl">Ctrl</option>
                  <option value="Alt">Alt</option>
                  <option value="Alt+Shift">Alt + Shift</option>
                  <option value="Ctrl+Shift">Ctrl + Shift</option>
                  <option value="Ctrl+Alt">Ctrl + Alt</option>
                </select>
              </Field>

              <div className="settings-section">
                <h3 className="settings-subtitle">
                  <Power size={18} /> Startup Behavior
                </h3>
                <div className="settings-option">
                  <label className="checkbox">
                    <input
                      type="checkbox"
                      checked={launchAtStartup}
                      onChange={event => setLaunchAtStartup(event.target.checked)}
                    />
                    <span>Launch Bergamotto at system startup</span>
                  </label>
                  <small className="settings-option-hint">
                    Automatically start Bergamotto when you log in to your computer.
                  </small>
                </div>
                <div className={`settings-option settings-suboption ${!launchAtStartup ? 'disabled' : ''}`}>
                  <label className={`checkbox ${!launchAtStartup ? 'disabled' : ''}`}>
                    <input
                      type="checkbox"
                      checked={launchSilently}
                      disabled={!launchAtStartup}
                      onChange={event => setLaunchSilently(event.target.checked)}
                    />
                    <span>Start silently in system tray</span>
                  </label>
                  <small className="settings-option-hint">
                    Keep Action Studio hidden at startup and show only the system tray icon.
                  </small>
                </div>
              </div>

              {fileMenuStatus?.supported && (
                <div className="settings-section">
                  <div className="managed-tool-header">
                    <h3 className="settings-subtitle">
                      <FolderPlus size={18} /> KDE Dolphin Context Menu
                    </h3>
                    <span className={`status-badge ${fileMenuStatus.installed ? 'status-system' : 'status-missing'}`}>
                      {fileMenuStatus.installed ? 'Installed' : 'Not installed'}
                    </span>
                  </div>
                  <p className="field-hint">
                    Adds &ldquo;Open in Bergamotto&rdquo; to Dolphin&apos;s right-click menu on Wayland &amp; X11 (<code>--radial-here</code>).
                  </p>
                  <div className="managed-tool-actions">
                    {fileMenuStatus.installed ? (
                      <button
                        type="button"
                        className="button secondary sm icon-text danger"
                        onClick={() => void toggleFileManagerMenu(false)}
                      >
                        <Trash2 size={13} /> Remove Dolphin Action
                      </button>
                    ) : (
                      <button
                        type="button"
                        className="button accent sm icon-text"
                        onClick={() => void toggleFileManagerMenu(true)}
                      >
                        <FolderPlus size={13} /> Install Dolphin Action
                      </button>
                    )}
                  </div>
                </div>
              )}
            </>
          )}

          {activeTab === 'paths' && (
            <>
              <Field label="Custom executable directories" hint="One absolute directory per line, searched in order before system PATH.">
                <textarea className="mono" rows={4} spellCheck={false} value={paths} onChange={event => setPaths(event.target.value)} />
              </Field>

              <fieldset className="field">
                <legend>Tool overrides</legend>
                {overrides.map(({ id, tool, path }) => (
                  <div className="tool-override" key={id}>
                    <input
                      className="mono"
                      placeholder="Tool name"
                      aria-label="Tool name"
                      required
                      value={tool}
                      onChange={event =>
                        setOverrides(
                          overrides.map(entry => (entry.id === id ? { ...entry, tool: event.target.value } : entry)),
                        )
                      }
                    />
                    <input
                      className="mono"
                      placeholder="Absolute executable path"
                      aria-label="Absolute executable path"
                      required
                      value={path}
                      onChange={event =>
                        setOverrides(
                          overrides.map(entry => (entry.id === id ? { ...entry, path: event.target.value } : entry)),
                        )
                      }
                    />
                    <button type="button" className="button secondary" onClick={() => setOverrides(overrides.filter(entry => entry.id !== id))}>
                      Remove
                    </button>
                  </div>
                ))}
                <button
                  className="button secondary"
                  type="button"
                  onClick={() => setOverrides([...overrides, { id: ++nextRowId.current, tool: '', path: '' }])}
                >
                  Add override
                </button>
              </fieldset>
            </>
          )}

          {activeTab === 'tools' && (
            <>
              <div className="settings-section managed-tools-section">
                <h3 className="settings-subtitle">
                  <Wrench size={18} /> Managed Tools (Fallback Tooling)
                </h3>
                <p className="field-hint">
                  Required by starter actions. Overrides, custom paths, and system PATH are prioritized first; Bergamotto falls back to managed tools only if missing.
                </p>

                <div className="managed-tools-list">
                  {managedTools.map(tool => (
                    <div key={tool.id} className="managed-tool-card">
                      <div className="managed-tool-header">
                        <div className="managed-tool-title">
                          <strong>{tool.name}</strong>
                          <span className={`status-badge status-${tool.status}`}>
                            {tool.status === 'system'
                              ? 'System'
                              : tool.status === 'managed'
                              ? 'Managed'
                              : 'Missing'}
                          </span>
                        </div>
                        <div className="managed-tool-meta">
                          <span className="meta-item">
                            License: {tool.licenseName}
                            {tool.isCopyleft ? ' (Copyleft)' : ''}
                          </span>
                          {tool.status === 'managed' && tool.installedSizeBytes && (
                            <span className="meta-item">
                              Disk: {(tool.installedSizeBytes / (1024 * 1024)).toFixed(1)} MB
                            </span>
                          )}
                          {tool.status === 'missing' && tool.estimatedSizeBytes > 0 && (
                            <span className="meta-item">
                              Download: ~{(tool.estimatedSizeBytes / (1024 * 1024)).toFixed(1)} MB
                            </span>
                          )}
                        </div>
                      </div>

                      {tool.installedPath && (
                        <div className="managed-tool-path">
                          <code>{tool.installedPath}</code>
                        </div>
                      )}

                      <div className="managed-tool-actions">
                        {tool.status === 'managed' ? (
                          confirmUninstall === tool.id ? (
                            <>
                              <button
                                type="button"
                                className="button destructive sm"
                                onClick={() => void handleUninstall(tool.id)}
                              >
                                Confirm Remove
                              </button>
                              <button
                                type="button"
                                className="button secondary sm"
                                onClick={() => setConfirmUninstall(null)}
                              >
                                Cancel
                              </button>
                            </>
                          ) : (
                            <>
                              <button
                                type="button"
                                className="button secondary sm icon-text"
                                onClick={() => setActiveConsentTool(tool.id)}
                              >
                                <RefreshCw size={13} /> Reinstall
                              </button>
                              <button
                                type="button"
                                className="button secondary sm icon-text danger"
                                onClick={() => setConfirmUninstall(tool.id)}
                              >
                                <Trash2 size={13} /> Remove
                              </button>
                            </>
                          )
                        ) : tool.supportedOnCurrentPlatform ? (
                          <button
                            type="button"
                            className="button accent sm icon-text"
                            onClick={() => setActiveConsentTool(tool.id)}
                          >
                            <Download size={13} /> Install Managed Tool
                          </button>
                        ) : null}

                        {tool.manualInstructions && (
                          <div className="tool-cmd-hint">
                            <span>System command:</span>
                            <code>{tool.manualInstructions}</code>
                            <button
                              type="button"
                              className="button secondary sm icon-text"
                              onClick={() => void copyToolCmd(tool.id, tool.manualInstructions!)}
                              title="Copy command"
                            >
                              {copiedCmd === tool.id ? <Check size={12} /> : <Copy size={12} />}
                              {copiedCmd === tool.id ? 'Copied' : 'Copy'}
                            </button>
                          </div>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
              <div className="settings-section">
                <button className="button secondary sm icon-text" type="button" onClick={() => void openThirdPartyLicenses()}>
                  <FileText size={15} /> Open source licenses
                </button>
              </div>
            </>
          )}
        </fieldset>

        {error && (
          <p className="save-status invalid" role="alert">
            {error}
          </p>
        )}
        <div className="footer-buttons">
          <button className="button secondary" type="button" onClick={close} disabled={busy}>
            Cancel
          </button>
          <button className="button accent" type="submit" disabled={busy || isRecording}>
            Save settings
          </button>
        </div>
      </form>

      {activeConsentTool && (
        <ToolConsentDialog
          toolId={activeConsentTool}
          onClose={() => setActiveConsentTool(null)}
          onInstalled={() => {
            setActiveConsentTool(null);
            void loadManagedTools();
          }}
        />
      )}
    </dialog>
  );
}
