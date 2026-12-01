import { ArrowDown, ArrowUp, Plus, X } from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';
import type { ChangeEvent, ReactNode } from 'react';
import type { ActionDescriptor } from '../../types/actions';

export function Field({ label, children, hint }: { label: string; children: ReactNode; hint?: string }) {
  return <label className="field"><span>{label}</span>{children}{hint && <small>{hint}</small>}</label>;
}

export function Section({ title, detail, children }: { title: string; detail: string; children: ReactNode }) {
  return <section className="editor-section">
    <div className="section-title"><h3>{title}</h3><p>{detail}</p></div>
    <div className="section-fields">{children}</div>
  </section>;
}

export function Extensions({ values, update }: { values: string[]; update: (next: string[]) => void }) {
  const id = useId();
  const [text, setText] = useState('');
  function add() {
    const additions = text.split(/[\s,]+/).map(value => value.replace(/^\./, '').toLowerCase()).filter(Boolean);
    if (!additions.length) return;
    if (additions.includes('*')) update(['*']);
    else update([...new Set([...values.filter(value => value !== '*'), ...additions])]);
    setText('');
  }
  return <div className="field">
    <label htmlFor={id}>File extensions</label>
    <div className="chip-input">
      {values.map(value => <button type="button" className="chip" key={value} aria-label={`Remove ${value === '*' ? 'any extension' : value}`}
        onClick={() => update(values.filter(extension => extension !== value))}>
        {value === '*' ? 'Any extension' : value}<X size={12} />
      </button>)}
      <input id={id} value={text} spellCheck={false} placeholder="Add extension" onChange={event => setText(event.target.value)}
        onBlur={add} onKeyDown={event => {
          if (event.key === 'Enter' || event.key === ',') {
            event.preventDefault();
            add();
          }
        }} />
    </div>
    <small>Press Enter to add an extension. Use * for any file type.</small>
  </div>;
}

export function Arguments({ values, update }: { values: string[]; update: (next: string[]) => void }) {
  const id = useId();
  return <fieldset className="field argument-list">
    <legend>Arguments</legend>
    {values.map((value, index) => <div key={index}>
      <input className="mono" aria-label={`Argument ${index + 1}`} value={value} onChange={event => {
        update(values.map((argument, position) => position === index ? event.target.value : argument));
      }} />
      <button className="icon-button" type="button" aria-label={`Remove argument ${index + 1}`}
        onClick={() => update(values.filter((_, position) => position !== index))}><X size={16} /></button>
    </div>)}
    <button type="button" className="button secondary" aria-describedby={id} onClick={() => update([...values, ''])}>
      <Plus size={15} /> Add argument
    </button>
    <small id={id}>Enter each argument separately. Use ${'{input}'} and ${'{output}'} as file placeholders.</small>
  </fieldset>;
}

export function StringMap({ label, value, onChange, onError }: {
  label: string;
  value?: Record<string, string>;
  onChange: (value: Record<string, string>) => void;
  onError: (message: string) => void;
}) {
  const serialized = JSON.stringify(value ?? {}, null, 2);
  const [text, setText] = useState(serialized);
  const lastSynced = useRef(serialized);

  useEffect(() => {
    if (serialized !== lastSynced.current) {
      lastSynced.current = serialized;
      setText(serialized);
      onError('');
    }
  }, [serialized, onError]);

  function change(event: ChangeEvent<HTMLTextAreaElement>) {
    const raw = event.target.value;
    setText(raw);
    try {
      const next: unknown = JSON.parse(raw || '{}');
      if (typeof next !== 'object' || next === null || Array.isArray(next)
        || Object.values(next).some(value => typeof value !== 'string')) {
        throw new Error();
      }
      lastSynced.current = JSON.stringify(next, null, 2);
      onChange(next as Record<string, string>);
      onError('');
    } catch {
      onError(`${label} must be a JSON object with string values.`);
    }
  }
  return <Field label={label}><textarea rows={3} className="mono" spellCheck={false} value={text} onChange={change} /></Field>;
}

export function PipelineSteps({
  steps,
  actions,
  currentId,
  update,
}: {
  steps: string[];
  actions: ActionDescriptor[];
  currentId: string;
  update: (next: string[]) => void;
}) {
  const [selectedStep, setSelectedStep] = useState('');
  const choices = actions.filter(a => a.id !== currentId);
  const labelFor = (id: string) => choices.find(a => a.id === id)?.label ?? id;

  function addStep() {
    const next = selectedStep || choices[0]?.id;
    if (!next) return;
    update([...steps, next]);
  }

  function move(index: number, delta: -1 | 1) {
    const target = index + delta;
    if (target < 0 || target >= steps.length) return;
    const copy = [...steps];
    [copy[index], copy[target]] = [copy[target], copy[index]];
    update(copy);
  }

  return (
    <fieldset className="field pipeline-steps">
      <legend>Workflow steps</legend>
      {steps.map((stepId, index) => (
        <div className="pipeline-step-row" key={`${index}-${stepId}`}>
          <span className="slice-index-badge">#{index + 1}</span>
          <span className="pipeline-step-label">{labelFor(stepId)}</span>
          <code className="pill-code">{stepId}</code>
          <button type="button" className="icon-button" aria-label={`Move step ${index + 1} up`} disabled={index === 0} onClick={() => move(index, -1)}>
            <ArrowUp size={14} />
          </button>
          <button type="button" className="icon-button" aria-label={`Move step ${index + 1} down`} disabled={index === steps.length - 1} onClick={() => move(index, 1)}>
            <ArrowDown size={14} />
          </button>
          <button type="button" className="icon-button danger" aria-label={`Remove step ${index + 1}`} onClick={() => update(steps.filter((_, pos) => pos !== index))}>
            <X size={15} />
          </button>
        </div>
      ))}
      <div className="pipeline-add-row">
        <select aria-label="Choose action step" value={selectedStep || choices[0]?.id || ''} onChange={e => setSelectedStep(e.target.value)} disabled={!choices.length}>
          {choices.length ? choices.map(a => <option key={a.id} value={a.id}>{a.label || a.id} ({a.id})</option>) : <option value="">No other actions available</option>}
        </select>
        <button type="button" className="button secondary" disabled={!choices.length} onClick={addStep}>
          <Plus size={15} /> Add step
        </button>
      </div>
      <small>Each step runs in order; output files produced by a step feed directly into the next step.</small>
    </fieldset>
  );
}
