import { useEffect, useRef, useState } from 'react';
import type { ExecutorConfig } from '../../types/actions';
import { AVAILABLE_ICONS, ActionIcon } from '../ActionIcon';
import { Presence } from '../motion';

export function IconPicker({ value, type, onChange }: {
  value?: string;
  type: ExecutorConfig['type'];
  onChange: (icon: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    function onPointerDown(event: PointerEvent) {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    }
    window.addEventListener('pointerdown', onPointerDown);
    return () => window.removeEventListener('pointerdown', onPointerDown);
  }, [open]);

  return (
    <div className="icon-picker" ref={root} onKeyDown={event => {
      if (open && event.key === 'Escape') {
        event.preventDefault();
        setOpen(false);
      }
    }}>
      <button type="button" className="tile current" aria-label="Change icon" title="Change icon" aria-expanded={open}
        onClick={() => setOpen(!open)}>
        <ActionIcon icon={value} type={type} size={22} />
      </button>
      <Presence>
        {open && (
          <div className="menu icon-grid">
            {AVAILABLE_ICONS.map(({ id, label, icon: Icon }) => (
              <button key={id} type="button" aria-label={label} title={label} aria-pressed={value === id}
                onClick={() => {
                  onChange(id);
                  setOpen(false);
                }}>
                <Icon size={19} strokeWidth={1.7} aria-hidden="true" />
              </button>
            ))}
          </div>
        )}
      </Presence>
    </div>
  );
}
