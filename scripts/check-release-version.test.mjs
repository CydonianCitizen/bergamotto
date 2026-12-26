import assert from 'node:assert/strict';
import test from 'node:test';
import { versionProblems } from './check-release-version.mjs';

function files(overrides = {}) {
  return {
    packageVersion: '1.2.3-beta.1',
    lockVersion: '1.2.3-beta.1',
    cargo: '[workspace.package]\nversion = "1.2.3-beta.1"\n',
    cargoLock: '[[package]]\nname = "bergamot-tauri"\nversion = "1.2.3-beta.1"\n',
    tauri: { version: '1.2.3-beta.1', bundle: { windows: { wix: { version: '1.2.3' } } } },
    appSource: "export const APP_VERSION = '1.2.3-beta.1';",
    ...overrides,
  };
}

test('accepts matching versions and tag', () => {
  assert.deepEqual(versionProblems(files()), []);
  assert.deepEqual(versionProblems(files(), 'v1.2.3-beta.1'), []);
});

test('reports a stale MSI version', () => {
  const tauri = { version: '1.2.3-beta.1', bundle: { windows: { wix: { version: '1.2.2' } } } };
  assert.match(versionProblems(files({ tauri })).join(), /wix\) has 1\.2\.2/);
});

test('reports other stale or missing versions and a wrong tag', () => {
  assert.equal(versionProblems(files({ cargo: '', appSource: "APP_VERSION = '1.2.2'" })).length, 2);
  assert.match(versionProblems(files(), 'v1.2.2').join(), /Tag v1\.2\.2/);
});
