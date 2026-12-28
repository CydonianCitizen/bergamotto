import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createServer } from 'vite';

const server = await createServer({
  appType: 'custom',
  optimizeDeps: { noDiscovery: true },
  server: { middlewareMode: true, watch: null, ws: false },
});
after(() => server.close());

const { CommandPreview } = await server.ssrLoadModule('/src/components/ActionStudio/CommandPills.tsx');
const { OutputFields, ScriptFields } = await server.ssrLoadModule('/src/components/ActionStudio/Fields.tsx');
const { validateManifest } = await server.ssrLoadModule('/src/components/ActionStudio/manifest.ts');
const { default: action } = await server.ssrLoadModule('/shared/fixtures/valid-process.json');

function render(component, props) {
  return renderToStaticMarkup(createElement(component, props));
}

test('overwriting a batch stages the requested format but replaces the first input', () => {
  const props = { action: {
    ...action,
    executor: { ...action.executor, args: ['${output}'] },
    output: { mode: 'file', extension: 'md', suffix: '-new', overwriteOriginal: true },
  } };
  const preview = render(CommandPreview, props);
  assert.match(preview, /staged-output&gt;\.md/);
  assert.match(preview, /Replaces the first input.*file\.txt/);
  assert.doesNotMatch(preview, /file-new/);
  assert.match(render(OutputFields, props), /replaces the first input file/);
});

test('pipeline outputs show step requirements without ignored destination controls', () => {
  const props = { action: {
    ...action,
    executor: { type: 'pipeline', steps: ['step.one'] },
    output: { mode: 'file' },
  } };
  const fields = render(OutputFields, props);
  assert.match(fields, /At least one step must produce a file/);
  assert.doesNotMatch(fields, /Filename suffix|Overwrite/);
  assert.doesNotMatch(render(CommandPreview, props), /Target output/);
});

test('script file fields and validation stay specific to the script executor', () => {
  const executor = { type: 'script', interpreter: 'python3', scriptPath: '/tmp/test.py' };
  const fields = render(ScriptFields, { executor });
  assert.match(fields, /Script path/);
  assert.doesNotMatch(fields, /Script body/);
  assert.deepEqual(validateManifest({ ...action, executor }), []);
  assert.deepEqual(validateManifest({ ...action, executor: { ...executor, scriptBody: 'print(1)' } }),
    ['Choose either a script body or a script path.']);
});

test('an empty webhook URL blocks saving without unrelated executor errors', () => {
  const errors = validateManifest({ ...action, executor: { type: 'webhook', method: 'POST', url: '' } });
  assert.ok(errors.length > 0);
  assert.ok(errors.every(error => error.startsWith('executor.url')));
});
