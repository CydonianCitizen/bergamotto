import { fileDestination } from './output';
import { Terminal } from 'lucide-react';
import type { ActionDescriptor } from '../../types/actions';

export const VARIABLE_PILLS = [
  { token: '${input}', label: 'Input File', desc: 'Path to single input file' },
  { token: '${inputs}', label: 'All Input Files', desc: 'All selected input paths' },
  { token: '${output}', label: 'Output File', desc: 'Staged output target path' },
  { token: '${input_dir}', label: 'File Folder', desc: 'Directory containing input file' },
  { token: '${input_stem}', label: 'File Name (No Ext)', desc: 'Filename without extension' },
  { token: '${input_ext}', label: 'File Extension', desc: 'File extension (e.g. mp4)' },
  { token: '${work_dir}', label: 'Working Folder', desc: "Folder the command runs in: the input file's own folder unless you set another. Not a temporary folder" },
] as const;

export function VariablePills({
  onInsert,
}: {
  onInsert: (token: string) => void;
}) {
  return (
    <div className="variable-pills-bar">
      <span className="pills-title">Insert Variable:</span>
      <div className="pills-container">
        {VARIABLE_PILLS.map(pill => (
          <button
            key={pill.token}
            type="button"
            className="pill-button"
            title={`${pill.token} — ${pill.desc}`}
            onClick={() => onInsert(pill.token)}
          >
            <span className="pill-plus">+</span>
            <span className="pill-label">{pill.label}</span>
            <code className="pill-code">{pill.token}</code>
          </button>
        ))}
      </div>
    </div>
  );
}

export function CommandPreview({ action }: { action: ActionDescriptor }) {
  const inputExt = action.matching.extensions.find(ext => ext && ext !== '*') ?? 'txt';
  const inputDir = '~/sample';
  const inputStem = 'file';
  const fileName = `${inputStem}.${inputExt}`;
  const resolvedSample = `${inputDir}/${fileName}`;
  const outputExt = action.output.extension?.replace(/^\.+/, '') || inputExt;
  const suffix = action.output.suffix ?? '';
  const destination = fileDestination(action);
  const collision = !suffix && outputExt === inputExt;
  const outputPath = destination?.overwrite ? resolvedSample
    : `${inputDir}/${inputStem}${suffix}${collision ? ' (1)' : ''}.${outputExt}`;

  function interpolate(arg: string, workDir = inputDir): string {
    if (arg === '${inputs}') return resolvedSample;
    return arg
      .replaceAll('${input}', resolvedSample)
      .replaceAll('${input_dir}', inputDir)
      .replaceAll('${input_stem}', inputStem)
      .replaceAll('${input_ext}', inputExt)
      .replaceAll('${output}', destination ? `<staged-output>.${outputExt}` : '<no file output>')
      .replaceAll('${work_dir}', workDir);
  }

  let previewText = '';

  if (action.executor.type === 'process') {
    const program = action.executor.program || 'program';
    const configured = interpolate(action.executor.workingDirectory ?? '');
    const workDir = /^([/\\~]|[a-z]:)/i.test(configured) ? configured : [inputDir, configured].filter(Boolean).join('/');
    const args = (action.executor.args ?? []).map(arg => interpolate(arg, workDir));
    const escaped = args.map(a => (a.includes(' ') || a.includes('"') ? `"${a}"` : a));
    previewText = `${program} ${escaped.join(' ')}`.trim();
  } else if (action.executor.type === 'script') {
    const interpreter = action.executor.interpreter || 'bash';
    if (action.executor.scriptPath) {
      previewText = `${interpreter} ${action.executor.scriptPath} "${resolvedSample}"`;
    } else {
      const body = action.executor.scriptBody ?? '';
      previewText = `# Runs via ${interpreter} with $1="${resolvedSample}"\n${body.slice(0, 160)}${body.length > 160 ? '\n…' : ''}`;
    }
  } else if (action.executor.type === 'webhook') {
    const method = action.executor.method || 'POST';
    const url = action.executor.url || '<enter webhook URL>';
    const field = action.executor.fileFieldName ?? 'file';
    previewText = `curl -X ${method} "${url}" -F "${field}=@${resolvedSample}"`;
  } else if (action.executor.type === 'pipeline') {
    previewText = action.executor.steps.length
      ? action.executor.steps.map((step, i) => `${i + 1}. ${step}`).join('  →  ')
      : '(Add one or more actions to chain in sequence)';
  }

  return (
    <div className="command-preview-card">
      <div className="preview-header">
        <span className="preview-label">
          <Terminal size={14} /> Live Command Preview
        </span>
        <span className="preview-sample">
          Sample: <code>{fileName}</code>
        </span>
      </div>
      <pre className="preview-code mono">{previewText || '(Incomplete configuration)'}</pre>
      {destination && (
        <div className="preview-output-target">
          <span>{destination.overwrite ? `Replaces ${destination.original}` : 'Target output'}</span> <code>{outputPath}</code>
        </div>
      )}
    </div>
  );
}
