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
import type { ActionDescriptor, ExecutorConfig } from '../../types/actions';
import { Extensions, Field, OutputFields, PipelineSteps, ProcessFields, ScriptFields, SelectionMode, WebhookFields } from './Fields';
import { ColorPicker, IconPicker } from './Pickers';
import { CommandPreview } from './CommandPills';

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
      enabled: false,
      icon: 'cloud-upload',
      accentColor: '#ec4899',
      matching: { extensions: ['*'], cardinality: 'batch' },
      executor: {
        type: 'webhook',
        method: 'POST',
        url: '',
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
  hasCustomWork,
  actions = [],
  update,
  canSave = false,
  issues = [],
  busy = false,
  onSave,
  onEditStep,
}: {
  action: ActionDescriptor;
  hasCustomWork: boolean;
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

  const { executor } = action;

  function changeExecutor(executor: ExecutorConfig) {
    update({ ...action, executor });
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
                <span>Applying this recipe will replace the label, appearance, matching rules, command and output settings.</span>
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

              <SelectionMode
                value={action.matching.cardinality}
                update={cardinality => update({ ...action, matching: { ...action.matching, cardinality } })}
              />
            </div>
          </div>
        )}

        {step === 3 && (
          <div className="wizard-step-pane">
            <div className="wizard-pane-header">
              <h3>Command & Output Configuration</h3>
              <p>Build the command line and see the real-time execution preview below.</p>
            </div>

            <div className="wizard-form-box">
              {executor.type === 'process' && <ProcessFields executor={executor} changeExecutor={changeExecutor} />}
              {executor.type === 'script' && <ScriptFields executor={executor} changeExecutor={changeExecutor} />}
              {executor.type === 'webhook' && <WebhookFields executor={executor} changeExecutor={changeExecutor} />}
              {executor.type === 'pipeline' && (
                <PipelineSteps
                  steps={executor.steps}
                  actions={actions}
                  currentId={action.id}
                  update={steps => changeExecutor({ ...executor, steps })}
                  onEditStep={onEditStep}
                />
              )}
            </div>

            <div className="wizard-form-box">
              <OutputFields action={action} update={update} />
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
