# Frontend and font license audit

Generated from a fresh programmatic Vite production build in a temporary directory. The configured Vite plugins were retained, and every emitted output file was compared byte-for-byte with `dist`: passed (16 files).

The package-lock production graph contains 13 installed packages. The emitted npm module graph contains 10 package versions, plus 3 bundler/runtime helpers and 1 CSS asset(s) with Tailwind content.

## License texts included in the shipped frontend

| Package | Version | Declared license | Selected branch | Actual license files |
| --- | --- | --- | --- | --- |
| @fontsource-variable/inter | 5.3.2 | OFL-1.1 | OFL-1.1 | [OFL-1.1] LICENSE (3b0a5fca3d17942cde889069889dedbbbd075e9b599968c82a95f4d944e9b345) |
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
| tailwindcss | 4.3.5 | The emitted CSS contains Tailwind styles (Tailwind Preflight reset). |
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
| assets/inter-cyrillic-ext-wght-normal-msQlbvh4.woff2 | asset | 25988 | 3dbdfc81234bd786067d769931f1d0906c68d28680f642b5a3f2de7b46abb0fe | byte-for-byte match |
| assets/inter-cyrillic-wght-normal-2agz58b6.woff2 | asset | 18780 | 1edcfd00add24ab7d3d5615c581ebcfcb05f18490679092d25ed39551dba086c | byte-for-byte match |
| assets/inter-greek-ext-wght-normal-B3KD7d9_.woff2 | asset | 11332 | 9f4d457df581f97116a801ebbb317f42fd18c15362ac63622dcd783d757de798 | byte-for-byte match |
| assets/inter-greek-wght-normal-Cya7PFu9.woff2 | asset | 18908 | 3200c2fa36ae1ea9bf3090889e9c3fb97cab4422df551400eb46c2dca3c93ae3 | byte-for-byte match |
| assets/inter-vietnamese-wght-normal-DhWuCktV.woff2 | asset | 10300 | b3d4ae8f6a279afbc6693def1554dfdd725aa35e3fef0ded09e227c644a858be | byte-for-byte match |
| assets/inter-latin-wght-normal-B-_oQOMI.woff2 | asset | 48368 | 7607354f1c7c3affaa83d5efbc70b35528d5f4a9d2976f5537c21a5ffc9caa90 | byte-for-byte match |
| assets/inter-latin-ext-wght-normal-D1UEuuI2.woff2 | asset | 85164 | 8bfb02595f5ea5b0869793008207c2b3cd9f8bebb4760c53f761c23c5d80b110 | byte-for-byte match |
| assets/bergamotto-squircle-CNPard2P.svg | asset | 8011 | 181b0e8acaa7d0d493b9ad888ee8296bba0eecf5402ed1b1debae546decdfb4a | byte-for-byte match |
| assets/index-B72M-6SS.css | asset | 33077 | 993bfab8f335636e84129fda6eefb062ff1de7840e527ab6e26972e88201dc48 | byte-for-byte match |
| assets/index-Cw3eTtR4.js | chunk | 224322 | 74368d5348f1914a362a92a222ac62e0156d0b4f99c816a7e6d4df0a736db58a | byte-for-byte match |
| assets/RadialWheel-B1kK4Je4.js | chunk | 9797 | 23e66dc20da052498ad0f3d14132c4df3c68bcf71005ff25fc6276ffaa194917 | byte-for-byte match |
| assets/ActionStudio-DI8H1phq.js | chunk | 117832 | a09a0f945ea1207ea51864ea80a7e747ed4a5c0116712e390ddd7bf4ca5b0567 | byte-for-byte match |
| assets/Wheel-qrYe11VV.js | chunk | 30859 | 10148dd5e86964e132d77d80ab25921c0958971000e2f6453027293ae1169424 | byte-for-byte match |
| assets/ProgressHud-BzPRE_R7.js | chunk | 4170 | 8d7b9eb7d2ba8827012bc96ebfbfda78e2fe2714fd8ca522ca290032d8c85fdc | byte-for-byte match |
| assets/CopyButton-B4Oqs26l.js | chunk | 9221 | 8ce52968092d52bb235fffc400fc30d60ed8b69a747d65bb64a1143a75efd321 | byte-for-byte match |
| index.html | html | 395 | bc14d4624d0c7a0adf502458058bbb2f932cee7126f60bc3bc5d85e2e605e437 | byte-for-byte match |

No output differences; all dist files matched the temporary build byte-for-byte.

- `assets/index-B72M-6SS.css`: Tailwind Preflight reset

Runtime helpers observed in emitted module IDs: `Vite/Rollup CommonJS helper` (`\u0000commonjsHelpers.js`), `Vite modulepreload polyfill` (`\u0000vite/modulepreload-polyfill.js`), `Vite dynamic-import preload helper` (`\u0000vite/preload-helper.js`).

## Inter font assets

| Emitted font | Source file | Emitted SHA-256 | Source SHA-256 | Family / version / reserved-name check |
| --- | --- | --- | --- | --- |
| assets/inter-cyrillic-ext-wght-normal-msQlbvh4.woff2 | node_modules/@fontsource-variable/inter/files/inter-cyrillic-ext-wght-normal.woff2 | 3dbdfc81234bd786067d769931f1d0906c68d28680f642b5a3f2de7b46abb0fe | 3dbdfc81234bd786067d769931f1d0906c68d28680f642b5a3f2de7b46abb0fe | Inter Variable / Inter v21; binary Inter (262210) / No specific Reserved Font Name declaration was found in font package metadata or license text. |
| assets/inter-cyrillic-wght-normal-2agz58b6.woff2 | node_modules/@fontsource-variable/inter/files/inter-cyrillic-wght-normal.woff2 | 1edcfd00add24ab7d3d5615c581ebcfcb05f18490679092d25ed39551dba086c | 1edcfd00add24ab7d3d5615c581ebcfcb05f18490679092d25ed39551dba086c | Inter Variable / Inter v21; binary Inter (262210) / No specific Reserved Font Name declaration was found in font package metadata or license text. |
| assets/inter-greek-ext-wght-normal-B3KD7d9_.woff2 | node_modules/@fontsource-variable/inter/files/inter-greek-ext-wght-normal.woff2 | 9f4d457df581f97116a801ebbb317f42fd18c15362ac63622dcd783d757de798 | 9f4d457df581f97116a801ebbb317f42fd18c15362ac63622dcd783d757de798 | Inter Variable / Inter v21; binary Inter (262210) / No specific Reserved Font Name declaration was found in font package metadata or license text. |
| assets/inter-greek-wght-normal-Cya7PFu9.woff2 | node_modules/@fontsource-variable/inter/files/inter-greek-wght-normal.woff2 | 3200c2fa36ae1ea9bf3090889e9c3fb97cab4422df551400eb46c2dca3c93ae3 | 3200c2fa36ae1ea9bf3090889e9c3fb97cab4422df551400eb46c2dca3c93ae3 | Inter Variable / Inter v21; binary Inter (262210) / No specific Reserved Font Name declaration was found in font package metadata or license text. |
| assets/inter-latin-ext-wght-normal-D1UEuuI2.woff2 | node_modules/@fontsource-variable/inter/files/inter-latin-ext-wght-normal.woff2 | 8bfb02595f5ea5b0869793008207c2b3cd9f8bebb4760c53f761c23c5d80b110 | 8bfb02595f5ea5b0869793008207c2b3cd9f8bebb4760c53f761c23c5d80b110 | Inter Variable / Inter v21; binary Inter (262210) / No specific Reserved Font Name declaration was found in font package metadata or license text. |
| assets/inter-latin-wght-normal-B-_oQOMI.woff2 | node_modules/@fontsource-variable/inter/files/inter-latin-wght-normal.woff2 | 7607354f1c7c3affaa83d5efbc70b35528d5f4a9d2976f5537c21a5ffc9caa90 | 7607354f1c7c3affaa83d5efbc70b35528d5f4a9d2976f5537c21a5ffc9caa90 | Inter Variable / Inter v21; binary Inter (262210) / No specific Reserved Font Name declaration was found in font package metadata or license text. |
| assets/inter-vietnamese-wght-normal-DhWuCktV.woff2 | node_modules/@fontsource-variable/inter/files/inter-vietnamese-wght-normal.woff2 | b3d4ae8f6a279afbc6693def1554dfdd725aa35e3fef0ded09e227c644a858be | b3d4ae8f6a279afbc6693def1554dfdd725aa35e3fef0ded09e227c644a858be | Inter Variable / Inter v21; binary Inter (262210) / No specific Reserved Font Name declaration was found in font package metadata or license text. |

The emitted font files match the source WOFF2 files byte-for-byte. The Vite filename suffix is a content fingerprint, not a font-family rename: package metadata names Inter (v21), fc-query reports Inter, and CSS uses `Inter Variable`. No specific Reserved Font Name declaration appears in the package metadata or OFL text. The complete OFL 1.1 text is from `node_modules/@fontsource-variable/inter/LICENSE` (SHA-256 `3b0a5fca3d17942cde889069889dedbbbd075e9b599968c82a95f4d944e9b345`). Copyright attribution: Copyright 2016 The Inter Project Authors (https://github.com/rsms/inter) Inter-Italic[opsz,wght].ttf: Copyright 2016 The Inter Project Authors (https://github.com/rsms/inter).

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
| @fontsource-variable/inter | 5.3.2 |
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
