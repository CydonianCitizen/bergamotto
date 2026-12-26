// Checks that every file holding the app version agrees, and that a release tag matches it.
// Usage: node scripts/check-release-version.mjs [tag]   (prints the release tag)
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

export function versionProblems({ packageVersion, lockVersion, cargo, cargoLock, tauri, appSource }, tag) {
  const found = {
    'package-lock.json': lockVersion,
    'Cargo.toml': cargo.match(/^version = "([^"]+)"/m)?.[1],
    'Cargo.lock (bergamot-tauri)': cargoLock.match(/name = "bergamot-tauri"\r?\nversion = "([^"]+)"/)?.[1],
    'src-tauri/tauri.conf.json': tauri.version,
    'src/types/actions.ts (APP_VERSION)': appSource.match(/APP_VERSION = '([^']+)'/)?.[1],
  };
  const problems = Object.entries(found)
    .filter(([, version]) => version !== packageVersion)
    .map(([file, version]) => `${file} has ${version}, but package.json has ${packageVersion}`);
  // MSI versions are numeric, so they drop the pre-release part.
  const numeric = packageVersion.replace(/[-+].*$/, '');
  const msi = tauri.bundle?.windows?.wix?.version;
  if (msi !== numeric) problems.push(`src-tauri/tauri.conf.json (wix) has ${msi}, but the MSI version should be ${numeric}`);
  if (tag && tag !== `v${packageVersion}`) problems.push(`Tag ${tag} does not match v${packageVersion}`);
  return problems;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const read = path => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
  const packageVersion = JSON.parse(read('package.json')).version;
  const problems = versionProblems({
    packageVersion,
    lockVersion: JSON.parse(read('package-lock.json')).version,
    cargo: read('Cargo.toml'),
    cargoLock: read('Cargo.lock'),
    tauri: JSON.parse(read('src-tauri/tauri.conf.json')),
    appSource: read('src/types/actions.ts'),
  }, process.argv[2]);
  if (problems.length) {
    console.error(problems.join('\n'));
    process.exit(1);
  }
  console.log(`v${packageVersion}`);
}
