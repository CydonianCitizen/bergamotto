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
const { JsonDialog } = await server.ssrLoadModule('/src/components/ActionStudio/Dialogs.tsx');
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
  assert.doesNotMatch(fields, /Name ending|Replace the original/);
  assert.doesNotMatch(render(CommandPreview, props), /Saves/);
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

test('an action with several formats previews the first one and needs different names', () => {
  const formats = [
    { label: 'WebM', extension: 'webm', args: ['-c:v', 'vp9'] },
    { label: 'GIF', extension: 'gif' },
  ];
  const convert = {
    ...action,
    executor: { ...action.executor, args: ['${input}', '${format_args}', '${output}'] },
    output: { mode: 'file', formats },
  };
  const preview = render(CommandPreview, { action: convert });
  assert.match(preview, /-c:v vp9 &lt;staged-output&gt;\.webm/);
  assert.doesNotMatch(preview, /format_args/);
  assert.match(render(OutputFields, { action: convert }), /Formats to choose from.*WebM.*GIF/);
  assert.deepEqual(validateManifest(convert), []);
  const twice = { ...convert, output: { mode: 'file', formats: [formats[0], { ...formats[1], label: 'WebM' }] } };
  assert.match(validateManifest(twice)[0], /^output\.formats: /);
});

test('the JSON editor keeps its text and cannot save over a change made elsewhere', () => {
  const props = { action: { ...action, label: 'My edit' }, isNew: false, changed: false, current: action };
  const saveDisabled = /<button[^>]*disabled=""[^>]*>Save</;
  const open = render(JsonDialog, props);
  assert.doesNotMatch(open, /outside Bergamotto/);
  assert.doesNotMatch(open, saveDisabled);
  const changed = render(JsonDialog, { ...props, changed: true });
  assert.match(changed, /changed outside Bergamotto.*>Reload<.*My edit/s);
  assert.match(changed, saveDisabled);
  const deleted = render(JsonDialog, { ...props, changed: true, current: null });
  assert.match(deleted, /deleted outside Bergamotto.*My edit/s);
  assert.doesNotMatch(deleted, />Reload</);
  assert.match(deleted, saveDisabled);
});

test('every recipe with a program starts as a valid action', async () => {
  const { recipes } = await server.ssrLoadModule('/src/components/ActionStudio/recipes.ts');
  const { newAction } = await server.ssrLoadModule('/src/components/ActionStudio/manifest.ts');
  for (const recipe of recipes.filter(({ id }) => !['webhook', 'pipeline'].includes(id))) {
    assert.deepEqual(validateManifest({ ...newAction(), ...recipe.create() }), [], recipe.id);
  }
  const video = recipes.find(({ id }) => id === 'video-convert');
  assert.notEqual(video.create().id, video.create().id);
});
