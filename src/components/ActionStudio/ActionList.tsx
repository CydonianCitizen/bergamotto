import { Search } from 'lucide-react';
import { useState } from 'react';
import type { ActionDescriptor, ToolStatus } from '../../types/actions';
import { ActionIcon } from '../ActionIcon';
import { describeExtensions } from '../fileKinds';
import { Switch } from './Controls';

export function ActionList({ actions, selectedId, dependencies, onSelect, onToggle }: {
  actions: ActionDescriptor[];
  selectedId?: string;
  dependencies: Record<string, ToolStatus>;
  onSelect: (action: ActionDescriptor) => void;
  onToggle: (action: ActionDescriptor, enabled: boolean) => void;
}) {
  const [query, setQuery] = useState('');
  const text = query.trim().toLowerCase();
  const extension = text.replace(/^\./, '');
  const found = text ? actions.filter(action =>
    action.label.toLowerCase().includes(text)
    || action.id.toLowerCase().includes(text)
    || (extension && action.matching.extensions.some(value => value.toLowerCase().includes(extension)))) : actions;

  return (
    <div className="action-list">
      <label className="search">
        <Search size={16} aria-hidden="true" />
        <input type="search" aria-label="Search actions" placeholder="Search by name or file type"
          value={query} onChange={event => setQuery(event.target.value)} />
      </label>
      <ul>
        {found.map(action => {
          const tool = dependencies[action.id];
          return (
            <li key={action.id} className={action.id === selectedId ? 'selected' : ''}>
              <button type="button" aria-current={action.id === selectedId ? 'true' : undefined} onClick={() => onSelect(action)}>
                <span className="tile"><ActionIcon icon={action.icon} type={action.executor.type} /></span>
                <span>
                  {action.label || action.id}
                  <small>
                    {describeExtensions(action.matching.extensions)}
                    {tool?.source === 'missing' && <em>, needs {tool.tool}</em>}
                  </small>
                </span>
              </button>
              <Switch label={`Show ${action.label || action.id} on the wheel`} checked={action.enabled}
                onChange={enabled => onToggle(action, enabled)} />
            </li>
          );
        })}
      </ul>
      {!found.length && <p className="list-empty">{text ? 'No action with that name or file type' : 'No actions yet'}</p>}
    </div>
  );
}
