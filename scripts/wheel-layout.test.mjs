import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createServer } from 'vite';

const server = await createServer({
  configFile: false,
  appType: 'custom',
  esbuild: { jsx: 'automatic' },
  optimizeDeps: { noDiscovery: true },
  server: { middlewareMode: true, watch: null, ws: false },
});
after(() => server.close());

const { Wheel, labelFits } = await server.ssrLoadModule('/src/components/Wheel.tsx');
const { center, cornerRadius, hitWedge, innerRadius, outerRadius, sectorAt, sliceLabel, slicePath } =
  await server.ssrLoadModule('/src/components/wheelGeometry.ts');

const labels = ['Convert image to WebP', 'Archive files to ZIP', 'Copy SHA-256 checksums of every file'];

function renderWheel(props = {}, accentColor) {
  return renderToStaticMarkup(createElement(Wheel, {
    actions: labels.map(label => ({ id: label, label, accentColor, executor: { type: 'process' } })),
    activeIndex: null,
    onHover() {},
    onSelect() {},
    ...props,
  }));
}

/** Says, slice by slice, whether it is drawn in yellow. */
function yellowSlices(markup) {
  return [...markup.matchAll(/class="(wheel-slice [^"]*)"/g)].map(([, name]) => name.split(' ').includes('active'));
}

test('wedge labels pass full text to the fitted layout', () => {
  const markup = renderWheel();
  for (const label of labels) {
    assert.ok(markup.includes(`class="wheel-label" dir="auto">${label}</span>`), label);
  }
});

test('label boxes fit each wedge from one slice through a full page', () => {
  for (let count = 1; count <= 8; count++) {
    for (let index = 0; index < count; index++) {
      const box = sliceLabel(index, count).labelBox;
      assert.ok(box?.width > 0);
      for (const x of [box.x, box.x + box.width]) {
        for (const y of [box.y, box.y + box.height]) {
          assert.equal(hitWedge(x, y, count), index);
        }
      }
    }
  }
  assert.ok(sliceLabel(0, 3).labelBox.width > sliceLabel(0, 8).labelBox.width);
});

test('rounded slices stay between the hub and the rim, inside their own sector', () => {
  for (let count = 1; count <= 8; count++) {
    // The points of the outline: start, outer corners, inner corners.
    const numbers = slicePath(count).match(/-?\d+(\.\d+)?/g).map(Number);
    const points = [[0, 1], [2, 3], [9, 10], [11, 12], [18, 19]].map(pair => pair.map(index => numbers[index]));
    for (const [x, y] of points) {
      const radius = Math.hypot(x - center, y - center);
      assert.ok(radius - cornerRadius >= innerRadius - 0.01 && radius + cornerRadius <= outerRadius + 0.01, `${count}: ${radius}`);
      const angle = Math.abs(Math.atan2(x - center, center - y)) * 180 / Math.PI;
      const toEdge = radius * Math.sin(Math.min(90, 180 / count - angle) * Math.PI / 180);
      assert.ok(count === 1 || toEdge > cornerRadius, `${count}: ${toEdge}`);
    }
  }
});

test('a dragged slice lands in the sector under the pointer', () => {
  for (let count = 1; count <= 8; count++) {
    for (let index = 0; index < count; index++) {
      const { icon: [x, y] } = sliceLabel(index, count);
      assert.equal(sectorAt(x, y, count), index);
      assert.equal(sectorAt(center + 3 * (x - center), center + 3 * (y - center), count), index);
    }
  }
});

test('yellow marks the slice under the pointer on the desktop, and the selected one in Studio', () => {
  assert.deepEqual(yellowSlices(renderWheel()), [false, false, false]);
  assert.deepEqual(yellowSlices(renderWheel({ activeIndex: 1 })), [false, true, false]);
  assert.deepEqual(yellowSlices(renderWheel({ activeIndex: 1, selectedId: labels[2] })), [false, false, true]);
});

test('action colors from older manifests do not change the wheel', () => {
  assert.equal(renderWheel({ activeIndex: 0 }, '#8b5cf6'), renderWheel({ activeIndex: 0 }));
});

test('the full name appears above the wheel only when the slice cuts it', () => {
  assert.ok(labelFits('Convert image to WebP', 86));
  assert.ok(!labelFits('Copy SHA-256 checksums of every file', 86));
  assert.match(renderWheel({ activeIndex: 2 }),
    /class="wheel-action-name" dir="auto" aria-hidden="true">Copy SHA-256 checksums of every file<\/div>/);
  assert.doesNotMatch(renderWheel({ activeIndex: 0 }), /wheel-action-name/);
});
