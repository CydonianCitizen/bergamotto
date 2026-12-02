# Frontend and font license audit

Generated from a fresh programmatic Vite production build in a temporary directory. The configured Vite plugins were retained, and every emitted output file was compared byte-for-byte with `dist`: passed (10 files).

The package-lock production graph contains 13 installed packages. The emitted npm module graph contains 10 package versions, plus 3 bundler/runtime helpers and 1 CSS asset(s) with Tailwind-generated content.

## License texts included in the shipped frontend

| Package | Version | Declared license | Selected branch | Actual license files |
| --- | --- | --- | --- | --- |
| @fontsource-variable/dm-sans | 5.3.0 | OFL-1.1 | OFL-1.1 | [OFL-1.1] LICENSE (6fbd040a29c2037a765dfb9f2561e9965b5c95c6dcb5dce516089d63d5f17af7) |
| @tauri-apps/api | 2.12.4 | Apache-2.0 OR MIT | Apache-2.0 | [Apache-2.0] LICENSE-APACHE-2.0 (0d542e0c8804e39aa7f37eb00da5a762149dc682d7829451287e11b938e94594)<br>[MIT] LICENSE-MIT (9dd42ea92cff2ede5cd477cbfcce051b2d0115c0ac7f368ee88cb545055dff1d) |
| @tauri-apps/plugin-dialog | 2.8.4 | MIT OR Apache-2.0 | MIT | [MIT] third-party/license-texts/tauri-apps-plugin-dialog-2.8.4/LICENSE_MIT (89ff9689dcf9dd53968785d05a26f7898bb169dbfcada8d032b3e68cf0d55607)<br>[Apache-2.0] third-party/license-texts/tauri-apps-plugin-dialog-2.8.4/LICENSE_APACHE-2.0 (0cec06e0e55fbc3dc5cee4fca9b607f66cb8f4e4dbcf3b3c013594dd156732e9) |
| ajv-formats | 3.0.1 | MIT | MIT | [MIT] LICENSE (9df3bb69929a3b650ed73b3bfa1756725aaff0ac296461605753547004eafeaf) |
| ajv | 8.20.0 | MIT | MIT | [MIT] LICENSE (a05350a88e318e4f5f2c2a1ff1e2e88daa4dd38e6e78b71cccae422bdc762cc3) |
| fast-deep-equal | 3.1.3 | MIT | MIT | [MIT] LICENSE (7bf9b2de73a6b356761c948d0e9eeb4be6c1270bd04c79cd489c1e400ffdfc1a) |
| lucide-react | 0.577.0 | ISC | ISC | [ISC] LICENSE (668dcc52803480e0a026b31140a4cae668772663cd764e5991d252eef03f98db) |
| react-dom | 19.3.1 | MIT | MIT | [MIT] LICENSE (da6d3703ed11cbe42bd212c725957c98da23cbff1998c05fa4b3d976d1a58e93) |
| react | 19.3.1 | MIT | MIT | [MIT] LICENSE (da6d3703ed11cbe42bd212c725957c98da23cbff1998c05fa4b3d976d1a58e93) |
| scheduler | 0.28.0 | MIT | MIT | [MIT] LICENSE (da6d3703ed11cbe42bd212c725957c98da23cbff1998c05fa4b3d976d1a58e93) |
| tailwindcss | 4.3.5 | MIT | MIT | [MIT] LICENSE (60e0b68c0f35c078eef3a5d29419d0b03ff84ec1df9c3f9d6e39a519a5ae7985) |
| vite | 7.3.8 | MIT | MIT | [ISC] LICENSE.md (a77a1c089806b39ad339535bdf3677f636c91d96693e8ad7b11fe733f650ea64) |

Every listed license file is copied in full from the installed npm package or the verified source fallback, hashed on each generation, and checked against its declared license expression. SPDX templates are not used as license text. Lucide React keeps its complete bundled license file, including the Feather MIT portion.

## Bundle and production npm graph differences

### Bundled code from development dependencies

| Package | Version | Bundle evidence |
| --- | --- | --- |
| tailwindcss | 4.3.5 | The emitted CSS contains Tailwind-generated styles (generated Tailwind @layer properties block; generated Tailwind --tw-* theme or utility properties). |
| vite | 7.3.8 | The emitted JavaScript contains Vite/Rollup runtime helpers: Vite/Rollup CommonJS helper, Vite modulepreload polyfill, Vite dynamic-import preload helper. |

### Production dependencies not present in the bundle module graph

| Package | Version | Declared license | License text found | Reason |
| --- | --- | --- | --- | --- |
| fast-uri | 3.1.9 | BSD-3-Clause | LICENSE (b010b0dfdfdb23d7396e03b82cd4621fc9bb8f95d6b0aea70b9c24e12074c786) | Installed in the production npm graph but no module from this package appears in the emitted Vite bundle. |
| json-schema-traverse | 1.0.0 | MIT | LICENSE (7bf9b2de73a6b356761c948d0e9eeb4be6c1270bd04c79cd489c1e400ffdfc1a) | Installed in the production npm graph but no module from this package appears in the emitted Vite bundle. |
| require-from-string | 2.0.2 | MIT | license (6ee0feb1f6ef996ff5a68600f8cf98909cf412d39ef3cdceaefd87d636fa1b7f) | Installed in the production npm graph but no module from this package appears in the emitted Vite bundle. |

Production-but-not-bundled packages were audited for a supported license expression and actual license text. Their license terms are not copied into the shipped notice because their code is not in the frontend output.

## Output and CSS inspection

| Output file | Type | Bytes | SHA-256 | Verification |
| --- | --- | --- | --- | --- |
| assets/dm-sans-latin-ext-wght-normal-BOFOeGcA.woff2 | asset | 18228 | a5d38fe99f930275684999b462c7123faa063d9e44e73b4b241723d884aa0f49 | byte-for-byte match |
| assets/dm-sans-latin-wght-normal-Xz1IZZA0.woff2 | asset | 36932 | 9fea608a947e67020c33cad9a6fe3d60c54119dfb8cff87768a8117a15ed7543 | byte-for-byte match |
| assets/index-BnTbhBEW.css | asset | 46703 | 1d0f48b96a2b93eb526b7bbd838a1e0b17e8e847b6bd8ece29c3156b0f480ab9 | byte-for-byte match |
| assets/index-geQLVnJB.js | chunk | 224318 | cbb6d7c9e5d5968ad2624ad120493de4b5e7dd9b49b8359775ea34f0b19e5027 | byte-for-byte match |
| assets/RadialWheel-BJp_5C9u.js | chunk | 6565 | f1748339e1a253a467f07c7473fa262aec5ed72aa7ff197a1009a67b66ba29e1 | byte-for-byte match |
| assets/ActionStudio-Chle0kog.js | chunk | 120606 | 8502000b491e0e3f007c9e4afc8309ff3f5632021a4896590f592a41ae91c764 | byte-for-byte match |
| assets/WheelSvg-CCx2FakE.js | chunk | 29700 | c273bca2d690daab4bdef9b854b21157d49eb7f6808cdeaf84ca9adf1ddb1a4e | byte-for-byte match |
| assets/ProgressHud-CUgOcjnD.js | chunk | 3514 | f1bdf3413523ada8dc0a96bddcff79e2b88c04796c96a244b1638b305a75bdf4 | byte-for-byte match |
| assets/ipc-BmNZ5jbY.js | chunk | 7181 | 72936790f99b806bae7e0ce68a4082cc4900cf3c4f21be3e31b1657f5e6cf90f | byte-for-byte match |
| index.html | html | 395 | 5970a9d2a1dbd8d7de27096fccdd2db6ee667c5a56d7ecd76dbc37c5a88c2f4a | byte-for-byte match |

No output differences; all dist files matched the temporary build byte-for-byte.

- `assets/index-BnTbhBEW.css`: generated Tailwind @layer properties block; generated Tailwind --tw-* theme or utility properties

Runtime helpers observed in emitted module IDs: `Vite/Rollup CommonJS helper` (`\u0000commonjsHelpers.js`), `Vite modulepreload polyfill` (`\u0000vite/modulepreload-polyfill.js`), `Vite dynamic-import preload helper` (`\u0000vite/preload-helper.js`).

## DM Sans font assets

| Emitted font | Source file | Emitted SHA-256 | Source SHA-256 | Family / version / reserved-name check |
| --- | --- | --- | --- | --- |
| assets/dm-sans-latin-ext-wght-normal-BOFOeGcA.woff2 | node_modules/@fontsource-variable/dm-sans/files/dm-sans-latin-ext-wght-normal.woff2 | a5d38fe99f930275684999b462c7123faa063d9e44e73b4b241723d884aa0f49 | a5d38fe99f930275684999b462c7123faa063d9e44e73b4b241723d884aa0f49 | DM Sans Variable / DM Sans v17; binary DM Sans 9pt (262406) / No specific Reserved Font Name declaration was found in font package metadata or license text. |
| assets/dm-sans-latin-wght-normal-Xz1IZZA0.woff2 | node_modules/@fontsource-variable/dm-sans/files/dm-sans-latin-wght-normal.woff2 | 9fea608a947e67020c33cad9a6fe3d60c54119dfb8cff87768a8117a15ed7543 | 9fea608a947e67020c33cad9a6fe3d60c54119dfb8cff87768a8117a15ed7543 | DM Sans Variable / DM Sans v17; binary DM Sans 9pt (262406) / No specific Reserved Font Name declaration was found in font package metadata or license text. |

The emitted font files match the source WOFF2 files byte-for-byte. The Vite filename suffix is a content fingerprint, not a font-family rename: package metadata names DM Sans (v17), fc-query reports DM Sans 9pt, and CSS uses `DM Sans Variable`. No specific Reserved Font Name declaration appears in the package metadata or OFL text. The complete OFL 1.1 text is from `node_modules/@fontsource-variable/dm-sans/LICENSE` (SHA-256 `6fbd040a29c2037a765dfb9f2561e9965b5c95c6dcb5dce516089d63d5f17af7`). Copyright attribution: Copyright 2014 The DM Sans Project Authors (https://github.com/googlefonts/dm-fonts) DMSans-Italic[opsz,wght].ttf: Copyright 2014 The DM Sans Project Authors (https://github.com/googlefonts/dm-fonts).

## Verified source fallback

### @tauri-apps/plugin-dialog@2.8.4

- Method: verified-exact-version-repository-tag; status: verified.
- Stage 1 package tarball: [https://registry.npmjs.org/@tauri-apps/plugin-dialog/-/plugin-dialog-2.8.4.tgz](https://registry.npmjs.org/@tauri-apps/plugin-dialog/-/plugin-dialog-2.8.4.tgz), SHA-256 `3eff363f336b8d62ee321bbf78b39988fd162e597c961f3ea1c00cf3de9ed791`, npm integrity `sha512-+6ZOiXenOaxXwb8qCbBPdT2jX2cFPaVVHGIskrpmJLpmWj+qKRTD6X/z9x7hTdSQn7NedcoXCkWGej4a7dC4lw==`, 6802 bytes. Its only license file was SPDX metadata (SHA-256 `eb8a6c84630461b352badcab1dbe5d0168c56d377358b2b8c86b51003272d5ef`); package.json SHA-256 `af8a8f5263c57545433dc83e79b88fad6f18c200657f7c6cc7ed6328eb7e8997`.
- Exact source: https://github.com/tauri-apps/plugins-workspace, tag `dialog-js-v2.8.4`, commit `128190689dbe59b59d344e01bf07b00862aa3791`.
- Chosen branch: MIT. Both permitted license texts were recovered.
- Provenance record: `third-party/license-texts/tauri-apps-plugin-dialog-2.8.4/PROVENANCE.md`.
- `MIT` text: `third-party/license-texts/tauri-apps-plugin-dialog-2.8.4/LICENSE_MIT` (SHA-256 `89ff9689dcf9dd53968785d05a26f7898bb169dbfcada8d032b3e68cf0d55607`; [upstream source](https://github.com/tauri-apps/plugins-workspace/blob/dialog-js-v2.8.4/plugins/dialog/LICENSE_MIT)).
- `Apache-2.0` text: `third-party/license-texts/tauri-apps-plugin-dialog-2.8.4/LICENSE_APACHE-2.0` (SHA-256 `0cec06e0e55fbc3dc5cee4fca9b607f66cb8f4e4dbcf3b3c013594dd156732e9`; [upstream source](https://github.com/tauri-apps/plugins-workspace/blob/dialog-js-v2.8.4/plugins/dialog/LICENSE_APACHE-2.0)).
- SPDX reconstruction was not used.

## Production package graph evidence

| Package | Version |
| --- | --- |
| @fontsource-variable/dm-sans | 5.3.0 |
| @tauri-apps/api | 2.12.4 |
| @tauri-apps/plugin-dialog | 2.8.4 |
| ajv-formats | 3.0.1 |
| ajv | 8.20.0 |
| fast-deep-equal | 3.1.3 |
| fast-uri | 3.1.9 |
| json-schema-traverse | 1.0.0 |
| lucide-react | 0.577.0 |
| react-dom | 19.3.1 |
| react | 19.3.1 |
| require-from-string | 2.0.2 |
| scheduler | 0.28.0 |

This report audits source license files for the complete installed production package graph and emits legal texts only for packages or generated assets present in the production bundle.
