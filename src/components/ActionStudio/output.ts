import type { ActionDescriptor } from '../../types/actions';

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
