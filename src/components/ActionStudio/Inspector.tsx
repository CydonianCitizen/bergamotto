import { ChevronRight, RotateCcw, RotateCw } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { ActionDescriptor, ExecutorConfig, ToolStatus } from '../../types/actions';
import ToolConsentDialog from '../ToolConsentDialog';
import { CommandPreview } from './CommandPills';
import { Group, Row, Select, Switch } from './Controls';
import { Extensions, Field, OutputFields, PipelineSteps, ProcessFields, ScriptFields, SelectionMode, StringMap, WebhookFields } from './Fields';
import { executors, platformLabels, platforms } from './manifest';
import { IconPicker } from './Pickers';
import { TestRun } from './TestRun';
import WebhookSecret from './WebhookSecret';

const optional = (value: string) => value || undefined;

export default function Inspector({
  action,
  actions,
  isNew,
  position,
  total,
  advanced,
  problem,
  toolStatus,
  update,
  save,
  onAdvanced,
  onFieldError,
  onMove,
  onEditStep,
  onEditJson,
  onDuplicate,
  onDelete,
  onToolInstalled,
}: {
  action: ActionDescriptor;
  actions: ActionDescriptor[];
  isNew: boolean;
  /** Place on the wheel, counted from 0, or -1 when the action is not on it. */
  position: number;
  total: number;
  advanced: boolean;
  /** Why the current edits are not saved. */
  problem: string;
  toolStatus?: ToolStatus;
  update: (next: ActionDescriptor) => void;
  save: () => Promise<boolean>;
  onAdvanced: (open: boolean) => void;
  onFieldError: (message: string) => void;
  onMove: (delta: -1 | 1) => void;
  onEditStep: (action: ActionDescriptor) => void;
  onEditJson: () => void;
  onDuplicate: () => void;
  onDelete: () => void;
  onToolInstalled: () => void;
}) {
  const [consentTool, setConsentTool] = useState<string | null>(null);
  const name = useRef<HTMLInputElement>(null);
  const executor = action.executor;

  useEffect(() => {
    if (isNew) name.current?.select();
  }, []);

  function patch(fields: Partial<ActionDescriptor>) {
    update({ ...action, ...fields });
  }

  function changeExecutor(executor: ExecutorConfig) {
    patch({ executor });
  }

  return (
    <div className="inspector-content">
      <div className="inspector-heading">
        <IconPicker value={action.icon} type={executor.type} onChange={icon => patch({ icon })} />
        <input
          ref={name}
          className="action-name"
          aria-label="Name"
          placeholder="Name"
          value={action.label}
          onChange={event => patch({ label: event.target.value })}
        />
      </div>

      {problem && <p className="notice" role="status">{problem}</p>}
      {toolStatus?.source === 'missing' && (
        <div className="notice">
          <span>Needs {toolStatus.tool} to run</span>
          <button type="button" className="button" onClick={() => setConsentTool(toolStatus.tool)}>Install</button>
        </div>
      )}

      <Group title="Works with">
        <Extensions
          values={action.matching.extensions}
          update={extensions => patch({ matching: { ...action.matching, extensions } })}
        />
        <SelectionMode
          value={action.matching.cardinality}
          update={cardinality => patch({ matching: { ...action.matching, cardinality } })}
        />
      </Group>

      {executor.type === 'webhook' && (
        <Group title="Sends to">
          <div className="card-body"><WebhookFields executor={executor} changeExecutor={changeExecutor} /></div>
        </Group>
      )}
      {executor.type === 'pipeline' && (
        <Group title="Runs">
          <div className="card-body">
            <PipelineSteps
              steps={executor.steps}
              actions={actions}
              currentId={action.id}
              update={steps => changeExecutor({ ...executor, steps })}
              onEditStep={onEditStep}
            />
          </div>
        </Group>
      )}

      <Group title="Result">
        <OutputFields action={action} update={update} />
      </Group>

      <Group>
        <Row label="Show on the wheel">
          <Switch checked={action.enabled} onChange={enabled => patch({ enabled })} />
        </Row>
        {position >= 0 && total > 1 && (
          <div className="row">
            <span>Position</span>
            <span className="stepper">
              <span>{position + 1} of {total}</span>
              <button type="button" className="icon-button" aria-label="Move counter-clockwise" title="Move counter-clockwise"
                onClick={() => onMove(-1)}><RotateCcw size={15} /></button>
              <button type="button" className="icon-button" aria-label="Move clockwise" title="Move clockwise"
                onClick={() => onMove(1)}><RotateCw size={15} /></button>
            </span>
          </div>
        )}
      </Group>

      <details className="advanced" open={advanced} onToggle={event => onAdvanced(event.currentTarget.open)}>
        <summary><ChevronRight size={15} aria-hidden="true" />Advanced</summary>

        <Group title="Program">
          <Row label="Runs a">
            <Select<ExecutorConfig['type']>
              value={executor.type}
              options={[['process', 'Command'], ['script', 'Script'], ['webhook', 'Web request'], ['pipeline', 'Chain of actions']]}
              onChange={type => {
                onFieldError('');
                changeExecutor(executors[type]());
              }}
            />
          </Row>
          <div className="card-body">
            {executor.type === 'process' && (
              <>
                <ProcessFields executor={executor} changeExecutor={changeExecutor} />
                <Field label="Working folder">
                  <input
                    className="mono"
                    value={executor.workingDirectory ?? ''}
                    placeholder="Folder of the file"
                    onChange={event => changeExecutor({ ...executor, workingDirectory: optional(event.target.value) })}
                  />
                </Field>
                <StringMap
                  label="Environment variables"
                  value={executor.env}
                  onError={onFieldError}
                  onChange={env => changeExecutor({ ...executor, env })}
                />
              </>
            )}
            {executor.type === 'script' && <ScriptFields executor={executor} changeExecutor={changeExecutor} />}
            {executor.type === 'webhook' && (
              <>
                <div className="field-grid">
                  <Field label="Method">
                    <input
                      className="mono"
                      value={executor.method}
                      onChange={event => changeExecutor({ ...executor, method: event.target.value.toUpperCase() })}
                    />
                  </Field>
                  <Field label="File field name">
                    <input
                      value={executor.fileFieldName ?? ''}
                      placeholder="file"
                      onChange={event => changeExecutor({ ...executor, fileFieldName: optional(event.target.value) })}
                    />
                  </Field>
                </div>
                <Field label="Keychain secret name" hint="Optional. Sent as a Bearer token.">
                  <input
                    value={executor.credentialKey ?? ''}
                    placeholder="my_api_token"
                    onChange={event => changeExecutor({ ...executor, credentialKey: optional(event.target.value) })}
                  />
                </Field>
                {executor.credentialKey?.trim() && (
                  <WebhookSecret key={executor.credentialKey} credentialKey={executor.credentialKey} />
                )}
                <StringMap
                  label="Headers"
                  value={executor.headers}
                  onError={onFieldError}
                  onChange={headers => changeExecutor({ ...executor, headers })}
                />
              </>
            )}
            <CommandPreview action={action} />
          </div>
          <Row label="Stop after, in seconds">
            <input
              className="row-input"
              type="number"
              min={1}
              max={4294967295}
              value={executor.timeoutSeconds ?? ''}
              placeholder="60"
              onChange={event => changeExecutor({
                ...executor,
                timeoutSeconds: event.target.value ? Number(event.target.value) : undefined,
              })}
            />
          </Row>
        </Group>

        <Group title="Details">
          <div className="card-body">
            <TestRun action={action} beforeRun={save} onToolInstalled={onToolInstalled} />
            <Field label="Notes">
              <textarea
                rows={2}
                value={action.description ?? ''}
                placeholder="What does this action do?"
                onChange={event => patch({ description: optional(event.target.value) })}
              />
            </Field>
            <fieldset className="field">
              <legend>Available on</legend>
              <div className="platforms">
                {platforms.map(platform => (
                  <label key={platform}>
                    <input
                      type="checkbox"
                      checked={action.platforms.includes(platform)}
                      onChange={event => patch({
                        platforms: event.target.checked
                          ? [...action.platforms, platform]
                          : action.platforms.filter(value => value !== platform),
                      })}
                    />
                    {platformLabels[platform]}
                  </label>
                ))}
              </div>
            </fieldset>
          </div>
          <div className="row">
            <span>Manifest<small className="mono">{action.id}</small></span>
            <button type="button" className="button" onClick={onEditJson}>Edit JSON</button>
          </div>
        </Group>
      </details>

      <div className="button-row inspector-actions">
        <button type="button" className="button" disabled={isNew} onClick={onDuplicate}>Duplicate</button>
        <button type="button" className="button danger" onClick={onDelete}>Delete</button>
      </div>

      {consentTool && (
        <ToolConsentDialog
          toolId={consentTool}
          onClose={() => setConsentTool(null)}
          onInstalled={() => {
            setConsentTool(null);
            onToolInstalled();
          }}
        />
      )}
    </div>
  );
}
