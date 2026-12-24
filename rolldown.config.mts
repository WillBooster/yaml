import { defineConfig } from 'rolldown';
import type { OutputOptions } from 'rolldown';

const output: OutputOptions = { cleanDir: false, dir: 'dist', preserveModules: true, preserveModulesRoot: 'src' };

export default defineConfig({
  external: [/^node:/],
  input: { index: 'src/index.ts', util: 'src/util.ts', cli: 'src/cli.ts' },
  output: [
    // Without `esModule: false`, CommonJS interop helpers would look for a `default` export instead of using the
    // whole module as the default import.
    { ...output, entryFileNames: '[name].js', esModule: false, format: 'cjs' },
    { ...output, entryFileNames: '[name].mjs', format: 'esm' },
  ],
  platform: 'neutral',
  transform: { target: 'es2020' },
  treeshake: { moduleSideEffects: false, propertyReadSideEffects: false },
});
