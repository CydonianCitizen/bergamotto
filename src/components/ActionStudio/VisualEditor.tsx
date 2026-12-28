import { Arguments, Extensions, Field, OutputFields, ScriptFields, PipelineSteps, Section, StringMap } from './Fields';
import { ColorPicker, IconPicker } from './Pickers';
import { CommandPreview, VariablePills } from './CommandPills';
import { TestSandbox } from './TestSandbox';
import { executors, platformLabels, platforms } from './manifest';
import type { ActionDescriptor, Cardinality, ExecutorConfig, ToolStatus } from '../../types/actions';
import WebhookSecret from './WebhookSecret';

const optional = (value: string) => value || undefined;

export default function VisualEditor({
  action,
  actions = [],
  isNew,
  isDirty = false,
  canSave = false,
  update,
  fieldError,
  onFieldError,
  onSave,
  onEditStep,
  onDependenciesRefresh,
  toolStatus,
}: {
  action: ActionDescriptor;
  actions?: ActionDescriptor[];
  isNew: boolean;
  isDirty?: boolean;
  canSave?: boolean;
  update: (next: ActionDescriptor) => void;
  fieldError: string;
  onFieldError: (message: string) => void;
  onSave?: () => Promise<boolean>;
  onEditStep?: (action: ActionDescriptor) => void;
  onDependenciesRefresh?: () => void;
  toolStatus?: ToolStatus;
}) {
  const executor = action.executor;

  function patch(fields: Partial<ActionDescriptor>) {
    update({ ...action, ...fields });
  }

  function changeExecutor(executor: ExecutorConfig) {
    patch({ executor });
  }

  function insertVariable(token: string) {
    if (executor.type !== 'process') return;
    changeExecutor({ ...executor, args: [...(executor.args ?? []), token] });
  }

  return (
    <div className="visual-editor">
      <Section title="Details & Styling" detail="Name, icon, and slice accent color as it appears on the radial wheel.">
        <div className="field-grid">
          <Field label="Action label">
            <input
              value={action.label}
              placeholder="Name this action"
              onChange={event => patch({ label: event.target.value })}
            />
          </Field>
          <Field label="Action ID" hint={isNew ? 'Unique action identifier.' : undefined}>
            <input
              className="mono"
              readOnly={!isNew}
              value={action.id}
              onChange={event => patch({ id: event.target.value })}
            />
          </Field>
        </div>

        <div className="field-grid">
          <Field label="Wedge Icon">
            <IconPicker
              value={action.icon}
              onChange={icon => patch({ icon })}
            />
          </Field>
          <Field label="Wedge Accent Color">
            <ColorPicker
              value={action.accentColor}
              onChange={accentColor => patch({ accentColor })}
            />
          </Field>
        </div>

        <Field label="Description">
          <textarea
            rows={2}
            value={action.description ?? ''}
            placeholder="What does this action do?"
            onChange={event => patch({ description: optional(event.target.value) })}
          />
        </Field>
      </Section>

      <Section title="Matching" detail="Choose which files and platforms can use this action.">
        <Extensions
          values={action.matching.extensions}
          update={extensions => patch({ matching: { ...action.matching, extensions } })}
        />
        <Field label="Selection mode">
          <select
            value={action.matching.cardinality}
            onChange={event =>
              patch({ matching: { ...action.matching, cardinality: event.target.value as Cardinality } })
            }
          >
            <option value="single">One file</option>
            <option value="each">Each file separately</option>
            <option value="batch">All files in one run</option>
          </select>
        </Field>
        <fieldset className="field">
          <legend>Platforms</legend>
          <div className="platforms">
            {platforms.map(platform => (
              <label key={platform}>
                <input
                  type="checkbox"
                  checked={action.platforms.includes(platform)}
                  onChange={event =>
                    patch({
                      platforms: event.target.checked
                        ? [...action.platforms, platform]
                        : action.platforms.filter(value => value !== platform),
                    })
                  }
                />
                {platformLabels[platform]}
              </label>
            ))}
          </div>
        </fieldset>
      </Section>

      <Section title="Executor" detail="Configure the command, script, or HTTP request to run.">
        <div className="field-grid">
          <Field label="Executor type">
            <select
              disabled={!!fieldError}
              value={executor.type}
              onChange={event => {
                onFieldError('');
                changeExecutor(executors[event.target.value as ExecutorConfig['type']]());
              }}
            >
              <option value="process">Process (CLI)</option>
              <option value="script">Script (Interpreter)</option>
              <option value="webhook">Webhook (HTTP)</option>
              <option value="pipeline">Chained Workflow (Pipeline)</option>
            </select>
          </Field>
          <Field label="Timeout (seconds)">
            <input
              type="number"
              min={1}
              max={4294967295}
              value={executor.timeoutSeconds ?? ''}
              placeholder="60"
              onChange={event =>
                changeExecutor({
                  ...executor,
                  timeoutSeconds: event.target.value ? Number(event.target.value) : undefined,
                })
              }
            />
          </Field>
        </div>

        {executor.type === 'process' && (
          <>
            <Field label="Program">
              <input
                className="mono"
                value={executor.program}
                placeholder="e.g. ffmpeg, imagemagick, pandoc"
                onChange={event => changeExecutor({ ...executor, program: event.target.value })}
              />
            </Field>
            <VariablePills onInsert={insertVariable} />
            <Arguments values={executor.args ?? []} update={args => changeExecutor({ ...executor, args })} />
            <Field label="Working directory">
              <input
                className="mono"
                value={executor.workingDirectory ?? ''}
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
            <div className="field-grid webhook-url">
              <Field label="Method">
                <input
                  className="mono"
                  value={executor.method}
                  onChange={event => changeExecutor({ ...executor, method: event.target.value.toUpperCase() })}
                />
              </Field>
              <Field label="URL">
                <input
                  type="url"
                  value={executor.url}
                  placeholder="https://"
                  onChange={event => changeExecutor({ ...executor, url: event.target.value })}
                />
              </Field>
            </div>
            <div className="field-grid">
              <Field label="File field name">
                <input
                  value={executor.fileFieldName ?? ''}
                  placeholder="file"
                  onChange={event => changeExecutor({ ...executor, fileFieldName: optional(event.target.value) })}
                />
              </Field>
              <Field label="Keychain secret name" hint="Optional secret stored in your OS keychain (sent as Bearer auth).">
                <input
                  value={executor.credentialKey ?? ''}
                  placeholder="e.g. my_api_token"
                  onChange={event => changeExecutor({ ...executor, credentialKey: optional(event.target.value) })}
                />
              </Field>
            </div>
            <StringMap
              label="Headers"
              value={executor.headers}
              onError={onFieldError}
              onChange={headers => changeExecutor({ ...executor, headers })}
            />
            {executor.credentialKey?.trim() && (
              <WebhookSecret key={executor.credentialKey} credentialKey={executor.credentialKey} />
            )}
          </>
        )}

        {executor.type === 'pipeline' && (
          <PipelineSteps
            steps={executor.steps}
            actions={actions}
            currentId={action.id}
            update={steps => changeExecutor({ ...executor, steps })}
            onEditStep={onEditStep}
          />
        )}

        <CommandPreview action={action} />
      </Section>

      <Section title="Output" detail="Choose where the result should go.">
        <OutputFields action={action} update={update} />
      </Section>

      <Section title="Test This Action" detail="Run this saved action on a local sample file to inspect output & duration.">
        <TestSandbox
          action={action}
          toolStatus={toolStatus}
          isDirty={isDirty}
          isNew={isNew}
          canSave={canSave}
          onSave={onSave}
          onDependenciesRefresh={onDependenciesRefresh}
        />
      </Section>
    </div>
  );
}
