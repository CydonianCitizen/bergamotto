import { ArrowDown, ArrowUp, ChevronRight, Edit3, Plus, X } from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import type { ActionDescriptor, Cardinality, ExecutorConfig, OutputFormat, OutputMode } from '../../types/actions';
import { VariablePills } from './CommandPills';
import { Row, Select, Switch } from './Controls';
import { fileDestination, withFixedFormat } from './output';

export function Field({ label, children, hint }: { label: string; children: ReactNode; hint?: string }) {
  return <label className="field"><span>{label}</span>{children}{hint && <small>{hint}</small>}</label>;
}

export function Extensions({ values, update }: { values: string[]; update: (next: string[]) => void }) {
  const [text, setText] = useState('');
  function add() {
    const additions = text.split(/[\s,]+/).map(value => value.replace(/^\./, '').toLowerCase()).filter(Boolean);
    if (!additions.length) return;
    if (additions.includes('*')) update(['*']);
    else update([...new Set([...values.filter(value => value !== '*'), ...additions])]);
    setText('');
  }
  const any = values.includes('*');
  return <div className="tokens">
    {any ? <span className="token any">Any file</span> : values.map(value => <span className="token" key={value}>
      {value.toUpperCase()}
      <button type="button" aria-label={`Remove ${value}`} onClick={() => {
        const rest = values.filter(extension => extension !== value);
        update(rest.length ? rest : ['*']);
      }}><X size={13} /></button>
    </span>)}
    <input aria-label="Add a file type" value={text} spellCheck={false} placeholder={any ? 'Limit to a type' : 'Add type'}
      onChange={event => setText(event.target.value)} onBlur={add} onKeyDown={event => {
        if (event.key === 'Enter' || event.key === ',') {
          event.preventDefault();
          add();
        }
      }} />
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
    <button type="button" className="button" aria-describedby={id}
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
        className="button"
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
      <legend>Steps</legend>
      {steps.map((stepId, index) => {
        const target = actions.find(a => a.id === stepId);
        const label = target?.label || stepId;
        return (
          <div className="pipeline-step-row" key={`${index}-${stepId}`}>
            <span className="pipeline-step-index">{index + 1}</span>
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
        <button type="button" className="button" disabled={!choices.length} onClick={addStep}>
          <Plus size={15} /> Add step
        </button>
      </div>
      <small>Each step works on the files made by the one before it.</small>
    </fieldset>
  );
}

type ScriptExecutor = Extract<ExecutorConfig, { type: 'script' }>;
type ProcessExecutor = Extract<ExecutorConfig, { type: 'process' }>;
type WebhookExecutor = Extract<ExecutorConfig, { type: 'webhook' }>;

export function SelectionMode({ value, update }: { value: Cardinality; update: (next: Cardinality) => void }) {
  return (
    <Row label="Several files">
      <Select value={value} onChange={update} options={[
        ['each', 'One at a time'],
        ['batch', 'All together'],
        ['single', 'Not allowed'],
      ]} />
    </Row>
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
    <Field label="Web address" hint="Your files are sent here.">
      <input
        type="url"
        value={executor.url}
        placeholder="https://your-server.example/upload"
        onChange={event => changeExecutor({ ...executor, url: event.target.value })}
      />
    </Field>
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

function Formats({ values, update, fix }: {
  values: OutputFormat[];
  update: (next: OutputFormat[]) => void;
  /** Keeps the only format left and stops asking. */
  fix: () => void;
}) {
  function change(index: number, fields: Partial<OutputFormat>) {
    update(values.map((format, position) => (position === index ? { ...format, ...fields } : format)));
  }
  return <fieldset className="field format-list">
    <legend>Formats to choose from</legend>
    {values.map((format, index) => <details key={index}>
      <summary>
        <ChevronRight size={15} aria-hidden="true" />
        <span>{format.label || 'New format'}<small>.{format.extension}</small></span>
        {values.length > 1 && (
          <button type="button" className="icon-button" aria-label={`Remove ${format.label || 'format'}`}
            onClick={event => {
              event.preventDefault();
              update(values.filter((_, position) => position !== index));
            }}><X size={15} /></button>
        )}
      </summary>
      <div className="field-grid">
        <Field label="Name">
          <input value={format.label} placeholder="e.g. MP4" onChange={event => change(index, { label: event.target.value })} />
        </Field>
        <Field label="File type">
          <input className="mono" value={format.extension} placeholder="e.g. mp4"
            onChange={event => change(index, { extension: event.target.value })} />
        </Field>
      </div>
      <Arguments values={format.args ?? []} update={args => change(index, { args })} />
    </details>)}
    <button type="button" className="button" onClick={() => update([...values, { label: '', extension: '' }])}>
      <Plus size={15} /> Add format
    </button>
    {values.length === 1 && (
      <button type="button" className="button" onClick={fix}>Always use {values[0].label || 'this format'}</button>
    )}
    <small>The wheel asks for one of these. Its arguments replace ${'{format_args}'} in the command.</small>
  </fieldset>;
}

export function OutputFields({ action, update }: {
  action: ActionDescriptor;
  update: (action: ActionDescriptor) => void;
}) {
  const { output } = action;
  const pipeline = action.executor.type === 'pipeline';
  const destination = fileDestination(action);
  const modes: [OutputMode, string][] = [
    ['none', pipeline ? 'What the steps make' : 'Nothing'],
    ['file', pipeline ? 'A file from the steps' : 'A new file'],
    ['clipboard', 'Text to the clipboard'],
    ['stdout', 'Text to Recent jobs'],
  ];
  return <>
    <Row label="Save">
      <Select value={output.mode} options={modes}
        onChange={mode => update({ ...action, output: { ...output, mode, overwriteOriginal: false } })} />
    </Row>
    {pipeline && output.mode === 'file' && (
      <p className="card-note">The steps choose the file names. At least one step must produce a file.</p>
    )}
    {destination && (
      <>
        {output.formats ? (
          <div className="card-body">
            <Formats values={output.formats}
              update={formats => update({ ...action, output: { ...output, formats } })}
              fix={() => update(withFixedFormat(action))} />
          </div>
        ) : (
          <>
            <Row label="Format">
              <input
                className="row-input"
                value={output.extension ?? ''}
                placeholder="Same as the original"
                onChange={event => update({ ...action, output: { ...output, extension: event.target.value || undefined } })}
              />
            </Row>
            <Row label="Ask for the format on the wheel">
              <Switch checked={false} onChange={() => {
                const extension = output.extension ?? '';
                update({ ...action, output: { ...output, extension: undefined, formats: [{ label: extension.toUpperCase(), extension }] } });
              }} />
            </Row>
          </>
        )}
        {!destination.overwrite && (
          <Row label="Name ending">
            <input
              className="row-input"
              value={output.suffix ?? ''}
              placeholder="None"
              onChange={event => update({ ...action, output: { ...output, suffix: event.target.value || undefined } })}
            />
          </Row>
        )}
        <Row label="Replace the original">
          <Switch checked={destination.overwrite}
            onChange={overwriteOriginal => update({ ...action, output: { ...output, overwriteOriginal } })} />
        </Row>
        {destination.overwrite && (
          <p className="card-note warning" role="alert">
            This replaces {destination.original} and keeps its name and extension.
          </p>
        )}
      </>
    )}
  </>;
}
