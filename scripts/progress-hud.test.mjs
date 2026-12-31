import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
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

test('a long error keeps its whole text and starts scrolled to its end', async () => {
  const { JobPill } = await server.ssrLoadModule('/src/components/ProgressHud.tsx');
  const message = `${'Details of the program. '.repeat(20)}The cause`;
  const job = { jobId: '1', label: 'Convert', fraction: 0, status: 'failed', message, hasOutput: false, showInHud: true };
  const markup = renderToStaticMarkup(createElement(JobPill, { job, showOutput: false }));
  assert.match(markup, /<article class="hud-pill failed">.*<div class="hud-copy">/);
  assert.ok(markup.includes(`>${message}</p>`));

  const styles = await readFile(new URL('../src/styles.css', import.meta.url), 'utf8');
  const [, rule] = styles.match(/^\.hud-pill\.failed \.hud-copy p \{([^}]*)\}/m);
  for (const declaration of ['display: flex', 'flex-direction: column-reverse', 'overflow: auto']) {
    assert.ok(rule.includes(`${declaration};`), declaration);
  }
});
