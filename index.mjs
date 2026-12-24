import * as YAML from './dist/index.mjs';

// Keeps `import YAML from '@willbooster/yaml'` working where the CommonJS build is not selected.
export default YAML;
export * from './dist/index.mjs';
