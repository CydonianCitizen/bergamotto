import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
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

test('format arguments always have a format, and the last format becomes a fixed one', async () => {
  const { withFixedFormat } = await server.ssrLoadModule('/src/components/ActionStudio/output.ts');
  const { default: convert } = await server.ssrLoadModule('/shared/starter-pack/ffmpeg-convert.json');
  assert.deepEqual(validateManifest(convert), []);
  const broken = { ...convert, output: { ...convert.output, formats: undefined } };
  assert.match(validateManifest(broken)[0], /^executor\.args: .*at least one format/);
  assert.match(render(OutputFields, { action: broken }), /Ask for the format on the wheel/);
  const embedded = { ...convert, executor: { ...convert.executor, args: ['x${format_args}'] } };
  assert.match(validateManifest(embedded)[0], /^executor\.args: Keep/);

  const last = { ...convert, output: { ...convert.output, formats: [convert.output.formats[0]] } };
  const fields = render(OutputFields, { action: last });
  assert.match(fields, /Add format.*Always use MP4/);
  assert.doesNotMatch(fields, /Remove MP4/);
  const fixed = withFixedFormat(last);
  assert.equal(fixed.output.formats, undefined);
  assert.equal(fixed.output.extension, 'mp4');
  assert.ok(convert.output.formats[0].args.every(arg => fixed.executor.args.includes(arg)));
  assert.deepEqual(validateManifest(fixed), []);
});

test('Archive files and its copies need a supported file format, including in the JSON editor', async () => {
  const { inspectManifest, adviseOn } = await server.ssrLoadModule('/src/components/ActionStudio/manifest.ts');
  const { default: starter } = await server.ssrLoadModule('/shared/starter-pack/zip-files.json');
  const copy = { ...starter, id: 'user.archive' };
  for (const output of [
    { mode: 'file' }, { mode: 'file', extension: 'txt' }, { mode: 'none', extension: 'zip' },
    { mode: 'file', formats: [...starter.output.formats, { label: 'Text', extension: 'txt' }] },
  ]) {
    const invalid = { ...copy, output };
    const issues = validateManifest(invalid);
    assert.equal(issues.length, 1);
    assert.match(adviseOn(issues[0]), /ZIP/);
    assert.deepEqual(inspectManifest(JSON.stringify(invalid)).issues, issues);
  }
  for (const extension of ['zip', 'tar', 'tar.gz', 'tar.xz', 'tar.bz2', 'tgz', 'txz', 'tbz2']) {
    assert.deepEqual(validateManifest({ ...copy, output: { mode: 'file', extension } }), []);
  }
  assert.deepEqual(validateManifest({ ...starter, executor: { ...starter.executor, scriptBody: 'print(1)' },
    output: { mode: 'file', extension: 'txt' } }), []);
});

test('dependency checks ignore wheel order and unrelated environment variables', async () => {
  const { dependencyKey } = await server.ssrLoadModule('/src/components/ActionStudio/manifest.ts');
  const { default: archive } = await server.ssrLoadModule('/shared/starter-pack/zip-files.json');
  const settings = { customPaths: [], toolOverrides: {} };
  const key = (env, windows = false) => dependencyKey([archive, { ...action, executor: { ...action.executor, env } }], settings, windows);
  assert.equal(key(), dependencyKey([action, archive], settings, false));
  assert.equal(key({ LANG: 'it_IT' }), key());
  assert.equal(key({ Path: '/other' }), key());
  assert.notEqual(key({ Path: '/other' }, true), key({}, true));
  assert.equal(key({ Path: '/other' }, true), key({ PATH: '/other', LANG: 'it_IT' }, true));
});

test('programs are looked up again only when an edit can change them', async () => {
  const { dependencyKey } = await server.ssrLoadModule('/src/components/ActionStudio/manifest.ts');
  const { default: convert } = await server.ssrLoadModule('/shared/starter-pack/ffmpeg-convert.json');
  const settings = { customPaths: [], toolOverrides: {}, modifierKey: 'Shift' };
  const key = (action = {}, executor = {}, changed = {}) =>
    dependencyKey([{ ...convert, ...action, executor: { ...convert.executor, ...executor } }], { ...settings, ...changed });
  assert.equal(key({ label: 'New name', enabled: false, sortOrder: 9 }, { args: ['-y'] }, { modifierKey: 'Alt' }), key());
  for (const different of [
    key({ id: 'other' }), key({}, { program: 'ffprobe' }), key({}, { env: { PATH: '/tools' } }),
    key({}, {}, { customPaths: ['/tools'] }), key({}, {}, { toolOverrides: { ffmpeg: '/tools/ffmpeg' } }),
  ]) assert.notEqual(different, key());
});

test('only an unedited older starter script is replaced, and nothing else changes', async () => {
  const { withCurrentScript } = await server.ssrLoadModule('/src/components/ActionStudio/starterScripts.ts');
  const { default: retired } = await server.ssrLoadModule('/shared/retired-scripts.json');
  for (const name of ['zip-files', 'unzip-files']) {
    const { default: starter } = await server.ssrLoadModule(`/shared/starter-pack/${name}.json`);
    assert.equal(await withCurrentScript(starter), null, 'the current script is not retired');
    const older = { ...starter, id: 'user.mine', label: 'Mine', executor: { ...starter.executor, scriptBody: `old ${name}`, timeoutSeconds: 5 } };
    assert.equal(await withCurrentScript(older), null, 'an edited script stays');
    retired[starter.id].push(createHash('sha256').update(older.executor.scriptBody).digest('hex'));
    assert.deepEqual(await withCurrentScript(older),
      { ...older, executor: { ...older.executor, scriptBody: starter.executor.scriptBody } });
  }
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
    const first = { ...newAction(), ...recipe.create() };
    const second = { ...newAction(), ...recipe.create() };
    assert.deepEqual(validateManifest(first), [], recipe.id);
    assert.notEqual(first.id, second.id);
    assert.match(first.id, /^user\.action-/, 'a new action never takes the id of a starter');
    // Editing one copy leaves the starter and the other copies alone.
    first.matching.extensions.push('changed');
    first.output.formats?.pop();
    assert.deepEqual({ ...newAction(), ...recipe.create(), id: second.id }, second);
  }
});
