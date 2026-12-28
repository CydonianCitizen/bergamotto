import checkManifest from 'virtual:action-validator';
import type { ActionDescriptor, ExecutorConfig, Platform } from '../../types/actions';

export function validateManifest(value: unknown) {
  if (checkManifest(value)) return [];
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

export function newAction(presetExtensions?: string[]): ActionDescriptor {
  return {
    schemaVersion: 1,
    id: `user.action-${crypto.randomUUID().slice(0, 8)}`,
    label: '',
    enabled: true,
    platforms: [...platforms],
    matching: { cardinality: 'single', extensions: presetExtensions && presetExtensions.length ? presetExtensions : ['*'] },
    executor: executors.process(),
    output: { mode: 'none', overwriteOriginal: false },
  };
}
