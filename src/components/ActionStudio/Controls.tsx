import { ChevronsUpDown } from 'lucide-react';
import type { ReactNode } from 'react';

export function Group({ title, children }: { title?: string; children: ReactNode }) {
  return (
    <section className="group">
      {title && <h3>{title}</h3>}
      <div className="card">{children}</div>
    </section>
  );
}

/** One setting: its name on the left, its control on the right. */
export function Row({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <label className="row">
      <span>{label}{hint && <small>{hint}</small>}</span>
      {children}
    </label>
  );
}

export function Switch({ checked, label, disabled, onChange }: {
  checked: boolean;
  /** Needed when the switch is not inside a Row. */
  label?: string;
  disabled?: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <input
      type="checkbox"
      role="switch"
      className="switch"
      aria-label={label}
      checked={checked}
      disabled={disabled}
      onChange={event => onChange(event.target.checked)}
    />
  );
}

export function Select<T extends string>({ value, label, disabled, options, onChange }: {
  value: T;
  label?: string;
  disabled?: boolean;
  options: [T, string][];
  onChange: (value: T) => void;
}) {
  return (
    <span className="select">
      <select aria-label={label} value={value} disabled={disabled} onChange={event => onChange(event.target.value as T)}>
        {options.map(([id, text]) => <option key={id} value={id}>{text}</option>)}
      </select>
      <ChevronsUpDown size={14} aria-hidden="true" />
    </span>
  );
}
