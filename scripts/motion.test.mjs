import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { after, test } from 'node:test';
import { createServer } from 'vite';

const server = await createServer({
  configFile: false,
  appType: 'custom',
  esbuild: { jsx: 'automatic' },
  optimizeDeps: { noDiscovery: true },
  server: { middlewareMode: true, watch: null, ws: false },
});
after(() => server.close());

const { advance, nearestAngle } = await server.ssrLoadModule('/src/components/spring.ts');
const { leaveTime, withLeaving } = await server.ssrLoadModule('/src/components/motion.tsx');
const read = path => readFile(new URL(`../${path}`, import.meta.url), 'utf8');

test('a spring settles on its target, whatever the length of the frames', () => {
  for (const frame of [1 / 240, 1 / 60, 0.5, 3]) {
    let spring = { value: 0, velocity: 0 };
    for (let time = 0; time < 3; time += frame) spring = advance(spring, 90, frame);
    assert.ok(Math.abs(spring.value - 90) < 0.01 && Math.abs(spring.velocity) < 0.1, `${frame}: ${spring.value}`);
  }
});

test('a spring takes the same path in one step or in many', () => {
  const start = { value: 10, velocity: -200 };
  let steps = start;
  for (let step = 0; step < 10; step++) steps = advance(steps, 90, 0.01);
  const once = advance(start, 90, 0.1);
  assert.ok(Math.abs(steps.value - once.value) < 1e-9 && Math.abs(steps.velocity - once.velocity) < 1e-6);
});

test('a spring keeps its speed when its target changes', () => {
  const moving = advance({ value: 0, velocity: 0 }, 90, 0.05);
  assert.ok(moving.velocity > 0);
  const turned = advance(moving, 0, 0.001);
  assert.ok(turned.value > moving.value, 'it still moves forward before it turns back');
});

test('slices turn the short way around', () => {
  assert.equal(nearestAngle(350, 10), 370);
  assert.equal(nearestAngle(10, 350), -10);
  assert.equal(nearestAngle(725, 0), 720);
  assert.equal(nearestAngle(45, 45), 45);
});

test('items that leave stay beside their old neighbors, and items that return are normal again', () => {
  const show = list => list.map(({ item, leaving }) => (leaving ? `-${item}` : item)).join(' ');
  const id = item => item;
  const shown = withLeaving([], ['a', 'b', 'c', 'd'], id);
  assert.equal(show(shown), 'a b c d');
  const fewer = withLeaving(shown, ['b', 'd'], id);
  assert.equal(show(fewer), '-a b -c d');
  assert.equal(show(withLeaving(fewer, ['new', 'd'], id)), '-a -b -c new d');
  assert.equal(show(withLeaving(fewer, ['a', 'b', 'd'], id)), 'a b -c d');
  assert.equal(show(withLeaving(fewer, [], id)), '-a -b -c -d');
});

test('windows wait for the animations that the page plays before it leaves', async () => {
  const [styles, wheel, windows, jobs] = await Promise.all(
    ['src/styles.css', 'src/components/RadialWheel.tsx', 'src-tauri/src/windows.rs', 'src-tauri/src/jobs.rs'].map(read));
  const css = name => Math.round(1000 * Number(styles.match(new RegExp(`--${name}: (\\.\\d+)s;`))[1]));
  const rust = (source, name) => Number(source.match(new RegExp(`const ${name}: Duration = Duration::from_millis\\((\\d+)\\)`))[1]);
  assert.equal(css('leave'), leaveTime);
  assert.equal(css('send'), Number(wheel.match(/sendTime = (\d+)/)[1]));
  assert.ok(rust(windows, 'WHEEL_LEAVE') > leaveTime);
  assert.ok(rust(jobs, 'LAST_PILL_LEAVE') > leaveTime);
  assert.ok(rust(jobs, 'PILL_LEAVE') >= leaveTime + 480, 'the pills below also slide up');
});
