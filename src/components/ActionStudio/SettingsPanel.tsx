import { Plus, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { errorText, ipc } from '../../ipc';
import { APP_VERSION, type AppSettings, type FileManagerMenuStatus, type ManagedToolInfo, type ModifierKey } from '../../types/actions';
import { CopyButton } from '../CopyButton';
import ToolConsentDialog from '../ToolConsentDialog';
import { Group, Row, Select, Switch } from './Controls';
import { Field } from './Fields';

const tabs = [['general', 'General'], ['tools', 'Tools'], ['paths', 'Paths']] as const;
const modifierKeys: ModifierKey[] = ['Shift', 'Ctrl', 'Alt', 'Alt+Shift', 'Ctrl+Shift', 'Ctrl+Alt'];
const megabytes = (bytes: number) => `${(bytes / (1024 * 1024)).toFixed(1)} MB`;

export default function SettingsPanel({ settings, dragSupported, close }: {
  settings: AppSettings;
  dragSupported: boolean;
  close: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const recorderRef = useRef<HTMLDivElement>(null);
  const nextRowId = useRef(0);
  const [activeTab, setActiveTab] = useState<typeof tabs[number][0]>('general');
  const [modifierKey, setModifierKey] = useState<ModifierKey>(settings.modifierKey);
  const [globalShortcut, setGlobalShortcut] = useState(settings.globalShortcut);
  const [isRecording, setIsRecording] = useState(false);
  const [shortcutStatus, setShortcutStatus] = useState<'idle' | 'valid' | 'conflict' | 'checking'>('idle');
  const [shortcutMessage, setShortcutMessage] = useState('');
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

  async function checkShortcut(candidate: string) {
    if (!candidate.trim()) {
      setShortcutStatus('idle');
      setShortcutMessage('');
      return;
    }
    setShortcutStatus('checking');
    setShortcutMessage('Checking whether the shortcut is free');
    try {
      await ipc.testGlobalShortcut(candidate);
      setShortcutStatus('valid');
      setShortcutMessage('The shortcut is free. Save to use it.');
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

  async function run(operation: () => Promise<void>) {
    setError('');
    try {
      await operation();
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
      className="sheet settings-sheet"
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
        <h2 id="settings-title">Settings</h2>
        <div className="segments" role="tablist" aria-label="Settings">
          {tabs.map(([id, label]) => (
            <button key={id} type="button" role="tab" aria-selected={activeTab === id} onClick={() => setActiveTab(id)}>
              {label}
            </button>
          ))}
        </div>
        <fieldset disabled={busy}>
          {activeTab === 'general' && (
            <>
              <Group title="Open the wheel">
                <div className="row" ref={recorderRef} tabIndex={isRecording ? -1 : undefined} onKeyDown={handleKeyDown}>
                  <span>
                    Keyboard shortcut
                    <small>{isRecording ? 'Press the new keys, or Esc to cancel' : 'Uses the files you copied'}</small>
                  </span>
                  {isRecording ? (
                    <button type="button" className="button small" onClick={() => setIsRecording(false)}>Cancel</button>
                  ) : (
                    <span className="shortcut">
                      <span className="keys">
                        {globalShortcut.trim() ? globalShortcut.split('+').map((key, index) => <kbd key={index}>{key}</kbd>) : 'Off'}
                      </span>
                      {globalShortcut.trim() && (
                        <button
                          type="button"
                          className="button small"
                          aria-label="Turn off keyboard shortcut"
                          onClick={() => {
                            setGlobalShortcut('');
                            setShortcutStatus('idle');
                            setShortcutMessage('');
                          }}
                        >
                          Turn off
                        </button>
                      )}
                      <button
                        type="button"
                        className="button small"
                        aria-label="Change keyboard shortcut"
                        onClick={() => {
                          setIsRecording(true);
                          setShortcutStatus('idle');
                          setShortcutMessage('');
                        }}
                      >
                        Change
                      </button>
                    </span>
                  )}
                </div>
                {shortcutStatus !== 'idle' && (
                  <p className={`card-note ${shortcutStatus === 'conflict' ? 'warning' : ''}`} role="status">{shortcutMessage}</p>
                )}
                <Row
                  label="Hold a key while dragging"
                  hint={dragSupported ? 'Opens the wheel under the files you drag' : 'Not available on Wayland'}
                >
                  <Switch
                    checked={dragSupported && settings.globalHookEnabled}
                    disabled={!dragSupported}
                    onChange={() => void run(ipc.toggleGlobalDrag)}
                  />
                </Row>
                {dragSupported && (
                  <Row label="Key to hold">
                    <Select
                      value={modifierKey}
                      options={modifierKeys.map(key => [key, key.replace('+', ' + ')])}
                      onChange={setModifierKey}
                    />
                  </Row>
                )}
                {fileMenuStatus?.supported && (
                  <Row label="Show in Dolphin" hint="Adds “Open in Bergamotto” to the right-click menu">
                    <Switch checked={fileMenuStatus.installed} onChange={enabled => void toggleFileManagerMenu(enabled)} />
                  </Row>
                )}
                <div className="row">
                  <span>Command<small className="mono">bergamot --radial-clipboard</small></span>
                  <CopyButton
                    text="bergamot --radial-clipboard"
                    title="For a shortcut that you set in your system"
                    ariaLabel="Copy the command"
                  />
                </div>
              </Group>

              <Group title="Startup">
                <Row label="Open at login">
                  <Switch checked={launchAtStartup} onChange={setLaunchAtStartup} />
                </Row>
                <Row label="Start in the tray" hint="Without opening this window">
                  <Switch checked={launchSilently} disabled={!launchAtStartup} onChange={setLaunchSilently} />
                </Row>
              </Group>

              <Group title="About">
                <div className="row">
                  <span>Version</span>
                  <span className="row-value">{APP_VERSION}</span>
                </div>
                <div className="row">
                  <span>Open source licenses</span>
                  <button type="button" className="button small" onClick={() => void run(ipc.openThirdPartyLicenses)}>Open</button>
                </div>
              </Group>
            </>
          )}

          {activeTab === 'tools' && (
            <>
              <Group title="Programs that actions can use">
                {managedTools.map(tool => (
                  <div key={tool.id} className="tool">
                    <div className="row">
                      <span>
                        {tool.name}
                        <small title={tool.installedPath ?? undefined}>
                          {tool.status === 'system' ? 'Found on this computer'
                            : tool.status === 'managed'
                            ? `Installed by Bergamotto${tool.installedSizeBytes ? `, ${megabytes(tool.installedSizeBytes)}` : ''}`
                            : `Not installed${tool.estimatedSizeBytes > 0 ? `, about ${megabytes(tool.estimatedSizeBytes)}` : ''}`}
                        </small>
                        <small>{tool.licenseName}{tool.isCopyleft ? ' (copyleft)' : ''}</small>
                      </span>
                      {tool.status === 'managed' ? (
                        confirmUninstall === tool.id ? (
                          <span className="button-row">
                            <button type="button" className="button small" onClick={() => setConfirmUninstall(null)}>Cancel</button>
                            <button type="button" className="button small danger" onClick={() => void handleUninstall(tool.id)}>Confirm removal</button>
                          </span>
                        ) : (
                          <span className="button-row">
                            <button type="button" className="button small" onClick={() => setActiveConsentTool(tool.id)}>Reinstall</button>
                            <button type="button" className="button small danger" onClick={() => setConfirmUninstall(tool.id)}>Remove</button>
                          </span>
                        )
                      ) : tool.supportedOnCurrentPlatform && (
                        <button
                          type="button"
                          className="button small"
                          title={tool.status === 'system' ? 'Adds a copy that Bergamotto uses if yours goes missing' : undefined}
                          onClick={() => setActiveConsentTool(tool.id)}
                        >
                          {tool.status === 'system' ? 'Install a copy' : 'Install'}
                        </button>
                      )}
                    </div>
                    {tool.manualInstructions && tool.status !== 'system' && (
                      <div className="command-line">
                        <code>{tool.manualInstructions}</code>
                        <CopyButton text={tool.manualInstructions} ariaLabel={`Copy the install command for ${tool.name}`} />
                      </div>
                    )}
                  </div>
                ))}
              </Group>
              <p className="group-note">
                Bergamotto looks in your own paths first, then in the system. It uses its own copy only when it finds nothing there.
              </p>
            </>
          )}

          {activeTab === 'paths' && (
            <Group title="Where to look for programs">
              <div className="card-body">
                <Field label="Folders" hint="One absolute path per line. They come before the system folders.">
                  <textarea className="mono" rows={3} spellCheck={false} value={paths} onChange={event => setPaths(event.target.value)} />
                </Field>
                <fieldset className="field">
                  <legend>Exact programs</legend>
                  {overrides.map(({ id, tool, path }) => (
                    <div className="kv-row" key={id}>
                      <input
                        className="mono"
                        placeholder="ffmpeg"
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
                        placeholder="/usr/bin/ffmpeg"
                        aria-label="Absolute executable path"
                        required
                        value={path}
                        onChange={event =>
                          setOverrides(
                            overrides.map(entry => (entry.id === id ? { ...entry, path: event.target.value } : entry)),
                          )
                        }
                      />
                      <button
                        type="button"
                        className="icon-button"
                        aria-label={`Remove ${tool || 'program'}`}
                        onClick={() => setOverrides(overrides.filter(entry => entry.id !== id))}
                      >
                        <X size={16} />
                      </button>
                    </div>
                  ))}
                  <button
                    className="button"
                    type="button"
                    onClick={() => setOverrides([...overrides, { id: ++nextRowId.current, tool: '', path: '' }])}
                  >
                    <Plus size={15} /> Add program
                  </button>
                </fieldset>
              </div>
            </Group>
          )}
        </fieldset>

        {error && <p className="error-text" role="alert">{error}</p>}
        <div className="sheet-actions">
          <button className="button" type="button" onClick={close} disabled={busy}>Cancel</button>
          <button className="button primary" type="submit" disabled={busy || isRecording}>Save</button>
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
