import checkManifest from 'virtual:action-validator';
import archiveExtensions from '../../../shared/archive-extensions.json';
import archiveFiles from '../../../shared/starter-pack/zip-files.json';
import type { ActionDescriptor, AppSettings, ExecutorConfig, Platform } from '../../types/actions';

export function validateManifest(value: unknown) {
  if (checkManifest(value)) {
    // JSON Schema cannot compare one property across items.
    const { executor, output } = value as ActionDescriptor;
    if (executor.type === 'script' && executor.scriptBody === archiveFiles.executor.scriptBody) {
      const extensions = output.formats?.map(format => format.extension) ?? [output.extension];
      if (output.mode !== 'file' || extensions.some(ext => !ext || !archiveExtensions.includes(ext))) {
        return ['Archive files needs a file output. Choose ZIP, TAR, TAR.GZ, TAR.XZ or TAR.BZ2.'];
      }
    }
    const labels = (output.formats ?? []).map(format => format.label);
    if (new Set(labels).size < labels.length) return ['output.formats: Give each format a different name.'];
    const formatArgs = executor.type === 'process' ? executor.args?.filter(arg => arg.includes('${format_args}')) ?? [] : [];
    if (formatArgs.some(arg => arg !== '${format_args}')) return ['executor.args: Keep ${format_args} in an argument of its own.'];
    return formatArgs.length && !labels.length ? ['executor.args: ${format_args} needs at least one format.'] : [];
  }
  return [...new Set((checkManifest.errors ?? []).map(error => {
    if (error.instancePath === '/executor/url') {
      return 'executor.url: Enter a valid HTTP or HTTPS webhook URL.';
    }
    if (error.instancePath === '/executor' && error.keyword === 'oneOf') {
      return 'Choose either a script body or a script path.';
    }
    const field = error.instancePath.replaceAll('/', '.').slice(1) || 'Manifest';
    const detail = error.keyword === 'additionalProperties'
      ? `Unexpected field "${String(error.params.additionalProperty)}"`
      : error.message;
    return `${field}: ${detail}`;
  }))];
}

const advice: [prefix: string, text: string][] = [
  ['label', 'Give the action a name.'],
  ['executor.url', 'Add a web address that starts with http:// or https://.'],
  ['executor.steps', 'Add at least one step.'],
  ['executor.program', 'Add the program to run, under Advanced.'],
  ['executor.interpreter', 'Add the program that runs the script, under Advanced.'],
  ['executor.scriptBody', 'Add a script, under Advanced.'],
  ['executor.scriptPath', 'Add the path of the script, under Advanced.'],
  ['executor.args: Keep', 'Keep Format Arguments in an argument of its own, under Advanced.'],
  ['executor.args: ${format_args}', 'Let the wheel ask for the format, or remove Format Arguments under Advanced.'],
  ['matching.extensions', 'Use letters and numbers for file types, such as PNG.'],
  ['output.extension', 'Use letters and numbers for the format, such as webp.'],
  ['output.formats: ', 'Give each format a different name.'],
  ['output.formats', 'Give each format a name and a file type, such as MP4 and mp4.'],
  ['platforms', 'Choose at least one system, under Advanced.'],
];

/** Says what to do about the first issue that `validateManifest` found. */
export function adviseOn(issue: string) {
  return advice.find(([prefix]) => issue.startsWith(prefix))?.[1] ?? issue;
}

/** Changes when an action or a setting can change which program an action runs. */
export function dependencyKey(actions: ActionDescriptor[], settings: AppSettings,
  windows = typeof navigator !== 'undefined' && navigator.userAgent.includes('Windows')) {
  const programs = actions.flatMap<[string, string, string?]>(({ id, executor }) => {
    if (executor.type === 'process') {
      const env = executor.env ?? {};
      const path = windows ? Object.keys(env).sort().find(name => name.toUpperCase() === 'PATH') : 'PATH';
      return [[id, executor.program, path && env[path]]];
    }
    return executor.type === 'script' ? [[id, executor.interpreter]] : [];
  });
  programs.sort(([a], [b]) => a.localeCompare(b));
  return JSON.stringify([settings.customPaths, settings.toolOverrides, programs]);
}

export function formatManifest(action: ActionDescriptor) {
  return JSON.stringify(action, null, 2);
}

export function inspectManifest(text: string): { action?: ActionDescriptor; issues: string[] } {
  try {
    const action: unknown = JSON.parse(text);
    const issues = validateManifest(action);
    return issues.length ? { issues } : { action: action as ActionDescriptor, issues };
  } catch (error) {
    return { issues: [error instanceof Error ? error.message : String(error)] };
  }
}

export const platforms: Platform[] = ['macos', 'windows', 'linux'];
export const platformLabels: Record<Platform, string> = { macos: 'macOS', windows: 'Windows', linux: 'Linux' };

export const executors: Record<ExecutorConfig['type'], () => ExecutorConfig> = {
  process: () => ({ type: 'process', program: '', args: [], timeoutSeconds: 60 }),
  script: () => ({ type: 'script', interpreter: '', scriptBody: '', timeoutSeconds: 60 }),
  webhook: () => ({ type: 'webhook', method: 'POST', url: '', timeoutSeconds: 60 }),
  pipeline: () => ({ type: 'pipeline', steps: [], timeoutSeconds: 300 }),
};

export function newAction(): ActionDescriptor {
  return {
    schemaVersion: 1,
    id: `user.action-${crypto.randomUUID().slice(0, 8)}`,
    label: '',
    enabled: true,
    platforms: [...platforms],
    matching: { cardinality: 'single', extensions: ['*'] },
    executor: executors.process(),
    output: { mode: 'none', overwriteOriginal: false },
  };
}
