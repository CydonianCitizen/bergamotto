import { fileDestination } from './output';
import { ArrowDown, ArrowUp, Edit3, Plus, X } from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import type { ActionDescriptor, Cardinality, ExecutorConfig, OutputMode } from '../../types/actions';
import { VariablePills } from './CommandPills';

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
  const nextUid = useRef(0);
  const [rows, setRows] = useState(() => values.map(value => ({ uid: ++nextUid.current, value })));

  useEffect(() => {
    setRows(current => {
      if (current.length === values.length && current.every((row, i) => row.value === values[i])) {
        return current;
      }
      return values.map((value, i) => ({ uid: current[i]?.uid ?? ++nextUid.current, value }));
    });
  }, [values]);

  function commit(nextRows: { uid: number; value: string }[]) {
    setRows(nextRows);
    update(nextRows.map(r => r.value));
  }

  return <fieldset className="field argument-list">
    <legend>Arguments</legend>
    {rows.map((row, index) => <div key={row.uid}>
      <input className="mono" aria-label={`Argument ${index + 1}`} value={row.value} onChange={event => {
        commit(rows.map(item => item.uid === row.uid ? { ...item, value: event.target.value } : item));
      }} />
      <button className="icon-button" type="button" aria-label={`Remove argument ${index + 1}`}
        onClick={() => commit(rows.filter(item => item.uid !== row.uid))}><X size={16} /></button>
    </div>)}
    <button type="button" className="button secondary" aria-describedby={id}
      onClick={() => commit([...rows, { uid: ++nextUid.current, value: '' }])}>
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
  const nextUid = useRef(0);
  const serialized = JSON.stringify(value ?? {});
  const [rows, setRows] = useState(() =>
    Object.entries(value ?? {}).map(([k, v]) => ({ uid: ++nextUid.current, key: k, val: v })),
  );
  const lastSynced = useRef(serialized);

  useEffect(() => {
    if (serialized !== lastSynced.current) {
      lastSynced.current = serialized;
      setRows(Object.entries(value ?? {}).map(([k, v]) => ({ uid: ++nextUid.current, key: k, val: v })));
      onError('');
    }
  }, [serialized, value, onError]);

  function sync(nextRows: { uid: number; key: string; val: string }[]) {
    setRows(nextRows);
    const seen = new Set<string>();
    const map: Record<string, string> = {};
    for (const row of nextRows) {
      const k = row.key.trim();
      if (!k) {
        if (row.val) {
          onError(`${label} entry needs a key name.`);
          return;
        }
        continue;
      }
      if (seen.has(k)) {
        onError(`${label} cannot contain duplicate key "${k}".`);
        return;
      }
      seen.add(k);
      map[k] = row.val;
    }
    lastSynced.current = JSON.stringify(map);
    onError('');
    onChange(map);
  }

  return (
    <fieldset className="field">
      <legend>{label}</legend>
      {rows.map((row, index) => (
        <div className="kv-row" key={row.uid}>
          <input
            className="mono"
            placeholder="Key"
            aria-label={`${label} key ${index + 1}`}
            value={row.key}
            onChange={event => sync(rows.map(r => (r.uid === row.uid ? { ...r, key: event.target.value } : r)))}
          />
          <input
            className="mono"
            placeholder="Value"
            aria-label={`${label} value ${index + 1}`}
            value={row.val}
            onChange={event => sync(rows.map(r => (r.uid === row.uid ? { ...r, val: event.target.value } : r)))}
          />
          <button
            type="button"
            className="icon-button"
            aria-label={`Remove ${label} entry ${index + 1}`}
            onClick={() => sync(rows.filter(r => r.uid !== row.uid))}
          >
            <X size={16} />
          </button>
        </div>
      ))}
      <button
        type="button"
        className="button secondary"
        onClick={() => setRows([...rows, { uid: ++nextUid.current, key: '', val: '' }])}
      >
        <Plus size={15} /> Add entry
      </button>
    </fieldset>
  );
}

export function PipelineSteps({
  steps,
  actions,
  currentId,
  update,
  onEditStep,
}: {
  steps: string[];
  actions: ActionDescriptor[];
  currentId: string;
  update: (next: string[]) => void;
  onEditStep?: (action: ActionDescriptor) => void;
}) {
  const [selectedStep, setSelectedStep] = useState('');
  const choices = actions.filter(a => a.id !== currentId);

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
      {steps.map((stepId, index) => {
        const target = actions.find(a => a.id === stepId);
        const label = target?.label || stepId;
        return (
          <div className="pipeline-step-row" key={`${index}-${stepId}`}>
            <span className="slice-index-badge">#{index + 1}</span>
            <span className="pipeline-step-label" title={label}>{label}</span>
            {!target ? (
              <span className="step-badge missing" title="Action manifest not found">Missing</span>
            ) : !target.enabled ? (
              <span className="step-badge disabled" title="Disabled steps cannot execute in pipelines">Disabled</span>
            ) : (
              <code className="pill-code" title={stepId}>{stepId}</code>
            )}
            {target && onEditStep && (
              <button
                type="button"
                className="icon-button"
                aria-label={`Edit ${label}`}
                title="Open step action"
                onClick={() => onEditStep(target)}
              >
                <Edit3 size={14} />
              </button>
            )}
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
        );
      })}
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

type ScriptExecutor = Extract<ExecutorConfig, { type: 'script' }>;
type ProcessExecutor = Extract<ExecutorConfig, { type: 'process' }>;
type WebhookExecutor = Extract<ExecutorConfig, { type: 'webhook' }>;

export function SelectionMode({ value, update }: { value: Cardinality; update: (next: Cardinality) => void }) {
  return (
    <Field label="Selection mode">
      <select value={value} onChange={event => update(event.target.value as Cardinality)}>
        <option value="single">One file</option>
        <option value="each">Each file separately</option>
        <option value="batch">All files in one run</option>
      </select>
    </Field>
  );
}

export function ProcessFields({ executor, changeExecutor }: {
  executor: ProcessExecutor;
  changeExecutor: (executor: ProcessExecutor) => void;
}) {
  const args = executor.args ?? [];
  return (
    <>
      <Field label="Program">
        <input
          className="mono"
          value={executor.program}
          placeholder="e.g. ffmpeg, imagemagick, pandoc"
          onChange={event => changeExecutor({ ...executor, program: event.target.value })}
        />
      </Field>
      <VariablePills onInsert={token => changeExecutor({ ...executor, args: [...args, token] })} />
      <Arguments values={args} update={args => changeExecutor({ ...executor, args })} />
    </>
  );
}

export function WebhookFields({ executor, changeExecutor }: {
  executor: WebhookExecutor;
  changeExecutor: (executor: WebhookExecutor) => void;
}) {
  return (
    <div className="field-grid webhook-url">
      <Field label="Method">
        <input
          className="mono"
          value={executor.method}
          onChange={event => changeExecutor({ ...executor, method: event.target.value.toUpperCase() })}
        />
      </Field>
      <Field label="URL" hint="Selected files will be sent to this URL when enabled.">
        <input
          type="url"
          value={executor.url}
          placeholder="https://your-server.example/upload"
          onChange={event => changeExecutor({ ...executor, url: event.target.value })}
        />
      </Field>
    </div>
  );
}

export function ScriptFields({ executor, changeExecutor }: {
  executor: ScriptExecutor;
  changeExecutor: (executor: ScriptExecutor) => void;
}) {
  return (
    <>
      <div className="field-grid">
        <Field label="Interpreter">
          <input
            className="mono"
            value={executor.interpreter}
            placeholder="e.g. python3, bash, node"
            onChange={event => changeExecutor({ ...executor, interpreter: event.target.value })}
          />
        </Field>
        <Field label="Script source">
          <select
            value={executor.scriptPath === undefined ? 'inline' : 'path'}
            onChange={event =>
              changeExecutor({
                ...executor,
                scriptBody: event.target.value === 'inline' ? '' : undefined,
                scriptPath: event.target.value === 'path' ? '' : undefined,
              })
            }
          >
            <option value="inline">Inline script</option>
            <option value="path">Script file</option>
          </select>
        </Field>
      </div>
      {executor.scriptPath === undefined ? (
        <Field label="Script body">
          <textarea
            className="mono"
            rows={6}
            spellCheck={false}
            value={executor.scriptBody ?? ''}
            onChange={event => changeExecutor({ ...executor, scriptBody: event.target.value })}
          />
        </Field>
      ) : (
        <Field label="Script path">
          <input
            className="mono"
            value={executor.scriptPath}
            onChange={event => changeExecutor({ ...executor, scriptPath: event.target.value })}
          />
        </Field>
      )}
    </>
  );
}

export function OutputFields({ action, update }: {
  action: ActionDescriptor;
  update: (action: ActionDescriptor) => void;
}) {
  const { output } = action;
  const pipeline = action.executor.type === 'pipeline';
  const destination = fileDestination(action);
  return <>
    <Field label="Output mode">
      <select
        value={output.mode}
        onChange={event => update({ ...action, output: { ...output, mode: event.target.value as OutputMode, overwriteOriginal: false } })}
      >
        <option value="none">{pipeline ? 'Use step outputs' : 'None'}</option>
        <option value="file">{pipeline ? 'Require file output from steps' : 'File'}</option>
        <option value="clipboard">Clipboard</option>
        <option value="stdout">Standard output</option>
      </select>
    </Field>
    {pipeline && output.mode === 'file' && (
      <small>Steps control filenames and overwriting. At least one step must produce a file.</small>
    )}
    {destination && (
      <>
        <div className="field-grid">
          <Field label={output.overwriteOriginal ? 'Temporary file extension' : 'Output extension'}>
            <input
              value={output.extension ?? ''}
              placeholder="Same as input"
              onChange={event => update({ ...action, output: { ...output, extension: event.target.value || undefined } })}
            />
          </Field>
          <Field label="Filename suffix">
            <input
              disabled={output.overwriteOriginal}
              value={destination.overwrite ? '' : output.suffix ?? ''}
              placeholder={destination.overwrite ? 'Original name retained' : 'e.g. -out'}
              onChange={event => update({ ...action, output: { ...output, suffix: event.target.value || undefined } })}
            />
          </Field>
        </div>
        <label className="checkbox">
          <input
            type="checkbox"
            checked={output.overwriteOriginal ?? false}
            onChange={event => update({ ...action, output: { ...output, overwriteOriginal: event.target.checked } })}
          />{' '}
          Overwrite {destination.original}
        </label>
        {output.overwriteOriginal && (
          <p className="schema-status invalid" role="alert">
            This replaces {destination.original} and keeps its name and extension.
          </p>
        )}
      </>
    )}
  </>;
}
