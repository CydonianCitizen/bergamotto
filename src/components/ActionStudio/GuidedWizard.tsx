import {
  Archive,
  ChevronLeft,
  ChevronRight,
  FileText,
  Film,
  Globe,
  Image,
  Music2,
  Sparkles,
} from 'lucide-react';
import { useState } from 'react';
import type { ActionDescriptor, Cardinality, OutputMode } from '../../types/actions';
import { Arguments, Extensions, Field, PipelineSteps } from './Fields';
import { ColorPicker, IconPicker } from './Pickers';
import { CommandPreview, VariablePills } from './CommandPills';

export const FILE_CATEGORIES = [
  { id: 'images', label: 'Images', icon: Image, extensions: ['png', 'jpg', 'jpeg', 'webp', 'gif', 'svg'] },
  { id: 'videos', label: 'Videos', icon: Film, extensions: ['mp4', 'mov', 'mkv', 'avi', 'webm'] },
  { id: 'audio', label: 'Audio', icon: Music2, extensions: ['mp3', 'wav', 'flac', 'aac', 'ogg', 'm4a'] },
  { id: 'docs', label: 'PDF & Docs', icon: FileText, extensions: ['pdf', 'txt', 'md', 'docx', 'csv'] },
  { id: 'archives', label: 'Archives', icon: Archive, extensions: ['zip', 'tar', 'gz', '7z', 'bz2'] },
  { id: 'any', label: 'Any File (*)', icon: Globe, extensions: ['*'] },
];

export const RECIPE_TEMPLATES: {
  id: string;
  title: string;
  description: string;
  icon: string;
  accentColor: string;
  create: () => Partial<ActionDescriptor>;
}[] = [
  {
    id: 'ffmpeg-convert',
    title: 'Convert Media Format (FFmpeg)',
    description: 'Convert video or audio files to standard MP4 / MP3 formats.',
    icon: 'film',
    accentColor: '#84cc16',
    create: () => ({
      label: 'Convert with FFmpeg',
      icon: 'film',
      accentColor: '#84cc16',
      matching: { extensions: ['mov', 'mkv', 'avi', 'webm'], cardinality: 'each' },
      executor: {
        type: 'process',
        program: 'ffmpeg',
        args: ['-i', '${input}', '-c:v', 'libx264', '-crf', '23', '${output}'],
        timeoutSeconds: 600,
      },
      output: { mode: 'file', extension: 'mp4', suffix: '-converted', overwriteOriginal: false },
    }),
  },
  {
    id: 'ffmpeg-compress',
    title: 'Compress Video',
    description: 'Reduce video file size using high-efficiency H.264 compression.',
    icon: 'video',
    accentColor: '#0ea5e9',
    create: () => ({
      label: 'Compress Video',
      icon: 'video',
      accentColor: '#0ea5e9',
      matching: { extensions: ['mp4', 'mov', 'mkv'], cardinality: 'each' },
      executor: {
        type: 'process',
        program: 'ffmpeg',
        args: ['-i', '${input}', '-vcodec', 'libx264', '-crf', '28', '${output}'],
        timeoutSeconds: 600,
      },
      output: { mode: 'file', extension: 'mp4', suffix: '-compressed', overwriteOriginal: false },
    }),
  },
  {
    id: 'script-runner',
    title: 'Run Script on File (Python / Bash)',
    description: 'Process files through a custom inline Python or Bash script.',
    icon: 'code',
    accentColor: '#8b5cf6',
    create: () => ({
      label: 'Process with Script',
      icon: 'code',
      accentColor: '#8b5cf6',
      matching: { extensions: ['*'], cardinality: 'batch' },
      executor: {
        type: 'script',
        interpreter: 'python3',
        scriptBody: `import sys\n\nfor path in sys.argv[1:]:\n    print(f"Working on: {path}")\n`,
        timeoutSeconds: 120,
      },
      output: { mode: 'stdout', overwriteOriginal: false },
    }),
  },
  {
    id: 'webhook-upload',
    title: 'Send File to Webhook / API',
    description: 'Upload files via multipart HTTP POST request to a webhook.',
    icon: 'cloud-upload',
    accentColor: '#ec4899',
    create: () => ({
      label: 'Upload to Webhook',
      icon: 'cloud-upload',
      accentColor: '#ec4899',
      matching: { extensions: ['*'], cardinality: 'batch' },
      executor: {
        type: 'webhook',
        method: 'POST',
        url: 'https://httpbin.org/post',
        fileFieldName: 'file',
        timeoutSeconds: 60,
      },
      output: { mode: 'none', overwriteOriginal: false },
    }),
  },
  {
    id: 'custom-cli',
    title: 'Custom CLI Command',
    description: 'Run any terminal command or CLI binary with your files.',
    icon: 'terminal',
    accentColor: '#f97316',
    create: () => ({
      label: 'Run CLI Command',
      icon: 'terminal',
      accentColor: '#f97316',
      matching: { extensions: ['*'], cardinality: 'single' },
      executor: {
        type: 'process',
        program: 'echo',
        args: ['Selected file is:', '${input}'],
        timeoutSeconds: 30,
      },
      output: { mode: 'stdout', overwriteOriginal: false },
    }),
  },
  {
    id: 'pipeline-chain',
    title: 'Chained Workflow (Pipeline)',
    description: 'Run multiple saved actions in sequence, passing outputs step by step.',
    icon: 'merge',
    accentColor: '#14b8a6',
    create: () => ({
      label: 'Chained Workflow',
      icon: 'merge',
      accentColor: '#14b8a6',
      matching: { extensions: ['*'], cardinality: 'each' },
      executor: {
        type: 'pipeline',
        steps: [],
        timeoutSeconds: 300,
      },
      output: { mode: 'none', overwriteOriginal: false },
    }),
  },
];

export function GuidedWizard({
  action,
  actions = [],
  update,
  canSave = false,
  issues = [],
  busy = false,
  onSave,
  onEditStep,
}: {
  action: ActionDescriptor;
  actions?: ActionDescriptor[];
  update: (next: ActionDescriptor) => void;
  canSave?: boolean;
  issues?: string[];
  busy?: boolean;
  onSave?: () => void;
  onEditStep?: (action: ActionDescriptor) => void;
}) {
  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [pendingRecipe, setPendingRecipe] = useState<string | null>(null);

  function applyRecipe(recipeId: string, confirmed = false) {
    const recipe = RECIPE_TEMPLATES.find(r => r.id === recipeId);
    if (!recipe) return;
    const hasCustomWork = Boolean(
      action.label.trim()
      && action.label !== 'New action'
      && !RECIPE_TEMPLATES.some(t => t.create().label === action.label),
    );
    if (!confirmed && hasCustomWork) {
      setPendingRecipe(recipeId);
      return;
    }
    setPendingRecipe(null);
    const partial = recipe.create();
    update({
      ...action,
      ...partial,
      id: action.id,
      executor: partial.executor ?? action.executor,
      matching: partial.matching ?? action.matching,
      output: partial.output ?? action.output,
    } as ActionDescriptor);
  }

  function toggleCategory(catExtensions: string[]) {
    const isAny = catExtensions.includes('*');
    if (isAny) {
      update({
        ...action,
        matching: { ...action.matching, extensions: ['*'] },
      });
      return;
    }

    const current = action.matching.extensions.filter(e => e !== '*');
    const allPresent = catExtensions.every(ext => current.includes(ext));

    let next: string[];
    if (allPresent) {
      next = current.filter(ext => !catExtensions.includes(ext));
      if (!next.length) next = ['*'];
    } else {
      next = [...new Set([...current, ...catExtensions])];
    }

    update({
      ...action,
      matching: { ...action.matching, extensions: next },
    });
  }

  function insertVariable(token: string) {
    if (action.executor.type !== 'process') return;
    update({
      ...action,
      executor: {
        ...action.executor,
        args: [...(action.executor.args ?? []), token],
      },
    });
  }

  return (
    <div className="guided-wizard-container">
      <div className="wizard-stepper">
        <button
          type="button"
          className={`wizard-step-tab ${step === 1 ? 'active' : ''}`}
          onClick={() => setStep(1)}
        >
          <span className="step-num">1</span>
          <span className="step-text">Recipe & Style</span>
        </button>
        <span className="step-divider" />
        <button
          type="button"
          className={`wizard-step-tab ${step === 2 ? 'active' : ''}`}
          onClick={() => setStep(2)}
        >
          <span className="step-num">2</span>
          <span className="step-text">Trigger Files</span>
        </button>
        <span className="step-divider" />
        <button
          type="button"
          className={`wizard-step-tab ${step === 3 ? 'active' : ''}`}
          onClick={() => setStep(3)}
        >
          <span className="step-num">3</span>
          <span className="step-text">Command & Output</span>
        </button>
      </div>

      <div className="wizard-content">
        {step === 1 && (
          <div className="wizard-step-pane">
            <div className="wizard-pane-header">
              <h3>Choose a Recipe Template</h3>
              <p>Start with a battle-tested action template or customize name and icon.</p>
            </div>

            <div className="recipe-grid">
              {RECIPE_TEMPLATES.map(recipe => (
                <button
                  key={recipe.id}
                  type="button"
                  className="recipe-card"
                  onClick={() => applyRecipe(recipe.id)}
                >
                  <div className="recipe-header">
                    <span className="recipe-icon" style={{ color: recipe.accentColor }}>
                      <Sparkles size={18} />
                    </span>
                    <strong>{recipe.title}</strong>
                  </div>
                  <p>{recipe.description}</p>
                </button>
              ))}
            </div>

            {pendingRecipe && (
              <div className="editor-alert" role="alert">
                <span>Applying this recipe will replace the current label, matching rules, and command.</span>
                <button type="button" className="button secondary sm" onClick={() => setPendingRecipe(null)}>
                  Keep mine
                </button>
                <button type="button" className="button accent sm" onClick={() => applyRecipe(pendingRecipe, true)}>
                  Replace
                </button>
              </div>
            )}

            <div className="wizard-form-box">
              <Field label="Action Label">
                <input
                  type="text"
                  placeholder="e.g. Convert to MP4"
                  value={action.label}
                  onChange={e => update({ ...action, label: e.target.value })}
                />
              </Field>

              <div className="field-grid">
                <Field label="Wedge Icon">
                  <IconPicker
                    value={action.icon}
                    onChange={icon => update({ ...action, icon })}
                  />
                </Field>
                <Field label="Accent Color">
                  <ColorPicker
                    value={action.accentColor}
                    onChange={accentColor => update({ ...action, accentColor })}
                  />
                </Field>
              </div>
            </div>
          </div>
        )}

        {step === 2 && (
          <div className="wizard-step-pane">
            <div className="wizard-pane-header">
              <h3>Which files should trigger this action?</h3>
              <p>Toggle common file formats or type custom extensions below.</p>
            </div>

            <div className="category-pill-grid">
              {FILE_CATEGORIES.map(cat => {
                const IconComp = cat.icon;
                const isAny = cat.extensions.includes('*');
                const selected = isAny
                  ? action.matching.extensions.includes('*')
                  : cat.extensions.every(ext => action.matching.extensions.includes(ext));

                return (
                  <button
                    key={cat.id}
                    type="button"
                    className={`category-pill ${selected ? 'selected' : ''}`}
                    onClick={() => toggleCategory(cat.extensions)}
                  >
                    <IconComp size={18} />
                    <strong>{cat.label}</strong>
                    <small>
                      {isAny ? 'Matches everything' : cat.extensions.slice(0, 3).map(e => `.${e}`).join(', ')}
                    </small>
                  </button>
                );
              })}
            </div>

            <div className="wizard-form-box">
              <Extensions
                values={action.matching.extensions}
                update={extensions =>
                  update({
                    ...action,
                    matching: { ...action.matching, extensions },
                  })
                }
              />

              <Field label="Selection mode">
                <select
                  value={action.matching.cardinality}
                  onChange={e =>
                    update({
                      ...action,
                      matching: {
                        ...action.matching,
                        cardinality: e.target.value as Cardinality,
                      },
                    })
                  }
                >
                  <option value="single">Single File Only (requires 1 file)</option>
                  <option value="each">Each File Separately (runs once per dropped file)</option>
                  <option value="batch">All Files in Batch (passes all files at once)</option>
                </select>
              </Field>
            </div>
          </div>
        )}

        {step === 3 && (
          <div className="wizard-step-pane">
            <div className="wizard-pane-header">
              <h3>Command & Output Configuration</h3>
              <p>Build the command line and see the real-time execution preview below.</p>
            </div>

            {action.executor.type === 'process' && (() => {
              const proc = action.executor;
              return (
                <div className="wizard-form-box">
                  <Field label="Command / Program Executable">
                    <input
                      type="text"
                      className="mono"
                      placeholder="e.g. ffmpeg, imagemagick, pandoc"
                      value={proc.program}
                      onChange={e =>
                        update({
                          ...action,
                          executor: { ...proc, program: e.target.value },
                        })
                      }
                    />
                  </Field>

                  <VariablePills onInsert={insertVariable} />
                  <Arguments
                    values={proc.args ?? []}
                    update={args =>
                      update({
                        ...action,
                        executor: { ...proc, args },
                      })
                    }
                  />
                </div>
              );
            })()}

            {action.executor.type === 'script' && (
              <div className="wizard-form-box">
                <Field label="Interpreter">
                  <input
                    type="text"
                    className="mono"
                    value={action.executor.interpreter}
                    onChange={e =>
                      update({
                        ...action,
                        executor: { ...action.executor, interpreter: e.target.value } as typeof action.executor,
                      })
                    }
                  />
                </Field>
                <Field label="Script Body">
                  <textarea
                    rows={6}
                    className="mono"
                    spellCheck={false}
                    value={action.executor.scriptBody ?? ''}
                    onChange={e =>
                      update({
                        ...action,
                        executor: { ...action.executor, scriptBody: e.target.value } as typeof action.executor,
                      })
                    }
                  />
                </Field>
              </div>
            )}

            {action.executor.type === 'webhook' && (
              <div className="wizard-form-box">
                <div className="field-grid">
                  <Field label="Method">
                    <input
                      type="text"
                      className="mono"
                      value={action.executor.method}
                      onChange={e =>
                        update({
                          ...action,
                          executor: { ...action.executor, method: e.target.value.toUpperCase() } as typeof action.executor,
                        })
                      }
                    />
                  </Field>
                  <Field label="Webhook URL">
                    <input
                      type="url"
                      value={action.executor.url}
                      onChange={e =>
                        update({
                          ...action,
                          executor: { ...action.executor, url: e.target.value } as typeof action.executor,
                        })
                      }
                    />
                  </Field>
                </div>
              </div>
            )}

            {action.executor.type === 'pipeline' && (() => {
              const pipe = action.executor;
              return (
                <div className="wizard-form-box">
                  <PipelineSteps
                    steps={pipe.steps}
                    actions={actions}
                    currentId={action.id}
                    update={steps => update({ ...action, executor: { ...pipe, steps } })}
                    onEditStep={onEditStep}
                  />
                </div>
              );
            })()}

            <div className="wizard-form-box">
              <Field label="Output Destination">
                <select
                  value={action.output.mode}
                  onChange={e =>
                    update({
                      ...action,
                      output: { ...action.output, mode: e.target.value as OutputMode },
                    })
                  }
                >
                  <option value="none">None (just execute)</option>
                  <option value="file">File (save output beside input)</option>
                  <option value="clipboard">Clipboard (copy result text)</option>
                  <option value="stdout">Standard Output (logs only)</option>
                </select>
              </Field>

              {action.output.mode === 'file' && (
                <div className="field-grid">
                  <Field label="Output Extension">
                    <input
                      type="text"
                      placeholder="e.g. mp4"
                      value={action.output.extension ?? ''}
                      onChange={e =>
                        update({
                          ...action,
                          output: { ...action.output, extension: e.target.value.trim() || undefined },
                        })
                      }
                    />
                  </Field>
                  <Field label="Filename Suffix">
                    <input
                      type="text"
                      placeholder="e.g. -converted"
                      value={action.output.suffix ?? ''}
                      onChange={e =>
                        update({
                          ...action,
                          output: { ...action.output, suffix: e.target.value || undefined },
                        })
                      }
                    />
                  </Field>
                </div>
              )}
            </div>

            <CommandPreview action={action} />
            {issues.length > 0 && (
              <div className="schema-status invalid" role="alert">
                <div>
                  {issues.map(issue => <p key={issue}>{issue}</p>)}
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      <div className="wizard-footer-nav">
        <button
          type="button"
          className="button secondary"
          disabled={step === 1}
          onClick={() => setStep(s => (s > 1 ? ((s - 1) as 1 | 2 | 3) : s))}
        >
          <ChevronLeft size={16} /> Back
        </button>
        <span className="step-indicator">Step {step} of 3</span>
        {step < 3 ? (
          <button
            type="button"
            className="button accent"
            onClick={() => setStep(s => (s < 3 ? ((s + 1) as 1 | 2 | 3) : s))}
          >
            Next <ChevronRight size={16} />
          </button>
        ) : (
          <button
            type="button"
            className="button accent"
            disabled={!canSave || busy}
            onClick={onSave}
          >
            Save Action
          </button>
        )}
      </div>
    </div>
  );
}
