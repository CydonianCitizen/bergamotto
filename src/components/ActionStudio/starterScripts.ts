import retired from '../../../shared/retired-scripts.json';
import extractArchive from '../../../shared/starter-pack/unzip-files.json';
import archiveFiles from '../../../shared/starter-pack/zip-files.json';
import type { ActionDescriptor } from '../../types/actions';

const current = [
  { hashes: retired['starter.zip-files'], scriptBody: archiveFiles.executor.scriptBody },
  { hashes: retired['starter.unzip-files'], scriptBody: extractArchive.executor.scriptBody },
];

/**
 * The action with the current starter script, or null when there is nothing to update.
 * Only an older script that nobody edited is replaced. Every other setting stays the same.
 */
export async function withCurrentScript(action: ActionDescriptor): Promise<ActionDescriptor | null> {
  const { executor } = action;
  if (executor.type !== 'script' || !executor.scriptBody) return null;
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(executor.scriptBody));
  const hash = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
  const starter = current.find(({ hashes }) => hashes.includes(hash));
  return starter ? { ...action, executor: { ...executor, scriptBody: starter.scriptBody } } : null;
}
