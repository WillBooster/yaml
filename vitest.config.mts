import { fileURLToPath } from 'node:url';

import { defineConfig } from 'vitest/config';

const resolveSource = (path: string): string => fileURLToPath(new URL(`src/${path}`, import.meta.url));

export default defineConfig({
  resolve: {
    alias: [
      { find: /^yaml$/, replacement: resolveSource('index.ts') },
      { find: /^yaml\/util$/, replacement: resolveSource('util.ts') },
    ],
  },
  test: {
    env: { TRACE_LEVEL: 'log' },
    globals: true,
  },
});
