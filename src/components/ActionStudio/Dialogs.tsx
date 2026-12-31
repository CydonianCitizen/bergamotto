import { useEffect, useRef, useState, type ReactNode } from 'react';
import { errorText } from '../../ipc';
import type { ActionDescriptor } from '../../types/actions';
import { ActionIcon } from '../ActionIcon';
import { formatManifest, inspectManifest } from './manifest';
import { recipes } from './recipes';

export function Dialog({ title, className = '', children, onClose }: {
  title: string;
  className?: string;
  children: ReactNode;
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => { dialog.current?.showModal(); }, []);
  return (
    <dialog ref={dialog} className={`sheet ${className}`} aria-label={title} onCancel={event => {
      event.preventDefault();
      onClose();
    }}>
      <h2>{title}</h2>
      {children}
    </dialog>
  );
}

export function NewActionDialog({ onChoose, onClose }: {
  onChoose: (recipe: typeof recipes[number]) => void;
  onClose: () => void;
}) {
  return (
    <Dialog title="What should it do?" onClose={onClose}>
      <div className="recipe-list">
        {recipes.map(recipe => (
          <button key={recipe.id} type="button" onClick={() => onChoose(recipe)}>
            <span className="tile"><ActionIcon icon={recipe.icon} type="process" /></span>
            <span>{recipe.title}<small>{recipe.description}</small></span>
          </button>
        ))}
      </div>
      <div className="sheet-actions">
        <button type="button" className="button" onClick={onClose}>Cancel</button>
      </div>
    </Dialog>
  );
}

export function JsonDialog({ action, isNew, changed, current, onReload, onSave, onClose }: {
  action: ActionDescriptor;
  isNew: boolean;
  /** The file no longer matches the revision that this dialog opened with. */
  changed: boolean;
  current: ActionDescriptor | null;
  onReload: () => void;
  onSave: (action: ActionDescriptor) => Promise<void>;
  onClose: () => void;
}) {
  const [text, setText] = useState(() => formatManifest(action));
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  // Saving can reorder the list first, so the file also changes while the dialog is busy.
  const conflict = changed && !busy;
  const result = inspectManifest(text);
  const issues = result.action && !isNew && result.action.id !== action.id
    ? ['Keep the ID, so the changes go to this action.']
    : result.issues;

  async function save() {
    if (!result.action || issues.length || conflict) return;
    setBusy(true);
    setError('');
    try {
      await onSave(result.action);
      onClose();
    } catch (reason) {
      setError(errorText(reason));
      setBusy(false);
    }
  }

  return (
    <Dialog title={action.label || 'New action'} className="json-sheet" onClose={() => { if (!busy) onClose(); }}>
      {conflict && (
        <div className="notice" role="alert">
          <span>{current
            ? 'This action changed outside Bergamotto. Reloading replaces the text below.'
            : 'This action was deleted outside Bergamotto. Copy the text below if you still need it.'}</span>
          {current && <button type="button" className="button" onClick={() => {
            setText(formatManifest(current));
            setError('');
            onReload();
          }}>Reload</button>}
        </div>
      )}
      <textarea
        className="mono"
        aria-label="Action manifest"
        spellCheck={false}
        disabled={busy}
        value={text}
        onChange={event => setText(event.target.value)}
      />
      <div className="json-issues" aria-live="polite">
        {[error, ...issues].filter(Boolean).map(issue => <p key={issue}>{issue}</p>)}
      </div>
      <div className="sheet-actions">
        <button type="button" className="button" disabled={busy} onClick={onClose}>Cancel</button>
        <button type="button" className="button primary" disabled={busy || conflict || issues.length > 0} onClick={() => void save()}>Save</button>
      </div>
    </Dialog>
  );
}
