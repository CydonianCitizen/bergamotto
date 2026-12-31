import type { ActionDescriptor } from '../../types/actions';

/** The action as it runs for its first output format. */
export function withFirstFormat(action: ActionDescriptor): ActionDescriptor {
  const format = action.output.formats?.[0];
  if (!format) return action;
  const { executor } = action;
  return {
    ...action,
    output: { ...action.output, extension: format.extension },
    executor: executor.type === 'process'
      ? { ...executor, args: executor.args?.flatMap(arg => (arg === '${format_args}' ? format.args ?? [] : [arg])) }
      : executor,
  };
}

/** The action with its first output format as the only one, so the wheel no longer asks. */
export function withFixedFormat(action: ActionDescriptor): ActionDescriptor {
  const fixed = withFirstFormat(action);
  return { ...fixed, output: { ...fixed.output, formats: undefined } };
}

const originalFiles = {
  single: 'the original file',
  each: 'each original file',
  batch: 'the first input file',
};

export function fileDestination(action: ActionDescriptor) {
  if (action.executor.type === 'pipeline' || action.output.mode !== 'file') return null;
  const original = originalFiles[action.matching.cardinality];
  return { original, overwrite: !!action.output.overwriteOriginal };
}
