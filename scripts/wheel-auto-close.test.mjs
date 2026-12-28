import assert from 'node:assert/strict';
import { after, beforeEach, mock, test } from 'node:test';
import { createServer } from 'vite';

const server = await createServer({
  configFile: false,
  appType: 'custom',
  optimizeDeps: { noDiscovery: true },
  server: { middlewareMode: true, watch: null, ws: false },
});
after(() => server.close());

const { blurDelay, idleDelay, wheelAutoClose } = await server.ssrLoadModule('/src/components/wheelAutoClose.ts');

beforeEach(() => {
  mock.timers.reset();
  mock.timers.enable({ apis: ['setTimeout'] });
});

function open(initial = {}) {
  const state = { nativeDrag: false, busy: false, hasFiles: false, hasFocus: true, closed: 0, ...initial };
  const autoClose = wheelAutoClose({
    nativeDrag: () => state.nativeDrag,
    busy: () => state.busy,
    hasFiles: () => state.hasFiles,
    hasFocus: () => state.hasFocus,
    close: () => { state.closed += 1; },
  });
  autoClose.touch();
  return { state, autoClose };
}

test('an empty wheel closes after a pause and input restarts it', () => {
  const { state, autoClose } = open();
  mock.timers.tick(idleDelay - 1);
  autoClose.touch();
  mock.timers.tick(idleDelay - 1);
  assert.equal(state.closed, 0);
  mock.timers.tick(1);
  assert.equal(state.closed, 1);
});

test('an empty wheel survives a click in the file manager', () => {
  const { state, autoClose } = open();
  state.hasFocus = false;
  autoClose.blur();
  mock.timers.tick(idleDelay - 1);
  assert.equal(state.closed, 0);
  mock.timers.tick(1);
  assert.equal(state.closed, 1);
});

test('a focused wheel with files stays open until it loses the focus', () => {
  const { state, autoClose } = open({ hasFiles: true });
  mock.timers.tick(idleDelay * 10);
  assert.equal(state.closed, 0);
  state.hasFocus = false;
  autoClose.blur();
  mock.timers.tick(blurDelay);
  assert.equal(state.closed, 1);
});

test('a wheel with files that gets the focus back stays open', () => {
  const { state, autoClose } = open({ hasFiles: true });
  autoClose.blur();
  autoClose.touch();
  mock.timers.tick(idleDelay * 10);
  assert.equal(state.closed, 0);
});

test('a wheel with files that never gets the focus closes after a pause', () => {
  const { state } = open({ hasFiles: true, hasFocus: false });
  mock.timers.tick(idleDelay);
  assert.equal(state.closed, 1);
});

test('a drag, action or consent delays the close', () => {
  const { state, autoClose } = open({ hasFiles: true, busy: true });
  autoClose.blur();
  mock.timers.tick(blurDelay + idleDelay);
  assert.equal(state.closed, 0);
  state.busy = false;
  mock.timers.tick(idleDelay);
  assert.equal(state.closed, 1);
});

test('the backend keeps control of native drag wheels', () => {
  const { state, autoClose } = open({ nativeDrag: true });
  autoClose.blur();
  mock.timers.tick(idleDelay * 10);
  assert.equal(state.closed, 0);
});
