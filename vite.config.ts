import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import Ajv from 'ajv';
import addFormats from 'ajv-formats';
import standalone from 'ajv/dist/standalone/index.js';
import { defineConfig, type Plugin } from 'vite';
import schema from './shared/schemas/action.schema.json';

function actionValidator(): Plugin {
  const id = 'virtual:action-validator';
  return {
    name: 'action-validator',
    resolveId: source => source === id ? '\0' + id : undefined,
    load(source) {
      if (source !== '\0' + id) return;
      const ajv = new Ajv({ discriminator: true, allErrors: true, strictRequired: false, code: { source: true, esm: true } });
      addFormats(ajv);
      // Match the Ajv helpers referenced by this schema's generated code.
      const imports = [
        'import lengthModule from "ajv/dist/runtime/ucs2length";',
        'import equalModule from "ajv/dist/runtime/equal";',
        'import { fullFormats } from "ajv-formats/dist/formats";',
        // Node and the browser bundler unwrap CommonJS defaults differently.
        'const ucs2length = lengthModule.default ?? lengthModule;',
        'const equal = equalModule.default ?? equalModule;',
      ].join('\n');
      const helpers: Record<string, string> = {
        'require("ajv/dist/runtime/ucs2length").default': 'ucs2length',
        'require("ajv/dist/runtime/equal").default': 'equal',
        'require("ajv-formats/dist/formats").fullFormats': 'fullFormats',
      };
      const code = standalone(ajv, ajv.compile({
        ...schema,
        properties: {
          ...schema.properties,
          // Validate only the selected branch so unrelated executors cannot add errors.
          executor: { ...schema.properties.executor, type: 'object', discriminator: { propertyName: 'type' } },
        },
      })).replace(/require\("[^"]+"\)(?:\.[a-zA-Z]+)?/g, match => {
        const helper = helpers[match];
        if (!helper) throw new Error(`Unknown schema validation helper ${match}`);
        return helper;
      });
      return imports + '\n' + code;
    },
  };
}

export default defineConfig({
  plugins: [react(), tailwindcss(), actionValidator()],
  optimizeDeps: { include: ['ajv/dist/runtime/ucs2length', 'ajv/dist/runtime/equal', 'ajv-formats/dist/formats'] },
  clearScreen: false,
  // Cargo writes thousands of files to `target`, and watching them blocks Vite for many seconds.
  server: { port: 1420, strictPort: true, watch: { ignored: ['**/target/**'] } },
  build: { target: ['es2022', 'safari16'], assetsInlineLimit: 0 },
});
