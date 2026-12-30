import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const read = path => readFile(new URL(`../src-tauri/${path}`, import.meta.url), 'utf8');

test('every app command is granted to a window, and every grant names a real command', async () => {
  const handler = (await read('src/lib.rs')).match(/generate_handler!\[([^\]]*)\]/)[1];
  const commands = [...handler.matchAll(/::(\w+)/g)].map(match => match[1]);
  const grants = [...(await read('permissions/windows.toml')).matchAll(/^commands\.allow = \[([^\]]*)\]/gm)]
    .flatMap(([, list]) => [...list.matchAll(/"(\w+)"/g)].map(match => match[1]));
  assert.ok(commands.length > 0);
  assert.deepEqual([...new Set(grants)].sort(), commands.sort());
});
