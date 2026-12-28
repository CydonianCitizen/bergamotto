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

const { WheelSvg } = await server.ssrLoadModule('/src/components/WheelSvg.tsx');
const { ACCENT_PALETTE } = await server.ssrLoadModule('/src/components/ActionStudio/Pickers.tsx');
const { hitWedge, wedge } = await server.ssrLoadModule('/src/components/wheelGeometry.ts');

function renderWheel(accentColor, activeIndex = 0) {
  return renderToStaticMarkup(createElement(WheelSvg, {
    actions: [
      { id: 'one', label: 'Convert image to WebP', accentColor, executor: { type: 'process' } },
      { id: 'two', label: 'Archive files to ZIP', executor: { type: 'process' } },
      { id: 'three', label: 'Copy SHA-256 checksums', executor: { type: 'process' } },
    ],
    activeIndex,
    onHover() {},
    onSelect() {},
  }));
}

function luminance(hex) {
  const [r, g, b] = [1, 3, 5].map(index => {
    const channel = parseInt(hex.slice(index, index + 2), 16) / 255;
    return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

test('active wedge text meets 4.5:1 contrast for each stock swatch', () => {
  const failures = [];
  for (const { hex, name } of ACCENT_PALETTE) {
    const ink = renderWheel(hex).match(/style="color:(#[0-9a-f]{6})/)?.[1];
    assert.ok(ink, `${name} supplies an explicit foreground`);
    const levels = [luminance(ink), luminance(hex)];
    const ratio = (Math.max(...levels) + 0.05) / (Math.min(...levels) + 0.05);
    if (ratio < 4.5) failures.push(`${name} ${ratio.toFixed(2)}:1`);
  }
  assert.deepEqual(failures, []);
});

test('wedge labels pass full text to the fitted layout', () => {
  const markup = renderWheel(undefined, null);
  for (const label of ['Convert image to WebP', 'Archive files to ZIP', 'Copy SHA-256 checksums']) {
    assert.ok(markup.includes(`class="wheel-label" dir="auto">${label}</div>`), label);
  }
});

test('label boxes fit each wedge from one slice through a full page', () => {
  for (let count = 1; count <= 8; count++) {
    for (let index = 0; index < count; index++) {
      const box = wedge(index, count).labelBox;
      assert.ok(box?.width > 0);
      for (const x of [box.x, box.x + box.width]) {
        for (const y of [box.y, box.y + box.height]) {
          assert.equal(hitWedge(x, y, count), index);
        }
      }
    }
  }
  assert.ok(wedge(0, 3).labelBox.width > wedge(0, 8).labelBox.width);
});

test('the active slice displays its full name above the wheel', () => {
  assert.match(renderWheel(undefined, 2), /class="wheel-action-name" dir="auto">Copy SHA-256 checksums<\/div>/);
});

test('custom colors use the same normalized hex for paint and contrast', () => {
  assert.equal(renderWheel('navy'), renderWheel(undefined));
  assert.equal(renderWheel('navy', null), renderWheel(undefined, null));
  assert.match(renderWheel('008'), /fill:#000088/);
  assert.match(renderWheel('#008'), /color:#f4faf0/);
});
