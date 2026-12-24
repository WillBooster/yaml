// wbfy:start oxlint-base
import type { OxlintConfig } from 'oxlint';

// oxlint-disable unicorn/prefer-module -- Oxlint only auto-discovers .ts config files, and CommonJS avoids ESM package loading issues.
const oxlintBaseConfig = require('@willbooster/oxlint-config');

const oxlintResolvedConfig: OxlintConfig = structuredClone(oxlintBaseConfig.default ?? oxlintBaseConfig);
oxlintResolvedConfig.options = { ...oxlintResolvedConfig.options, typeAware: true, typeCheck: true };
// wbfy:end oxlint-base

// These files keep upstream's code style so that upstream patches apply to them; see AGENTS_EXTRA.md.
oxlintResolvedConfig.ignorePatterns = [...(oxlintResolvedConfig.ignorePatterns ?? []), 'test/unit/upstream/**'];
const upstreamStyleRules = [
  'eqeqeq',
  'no-constant-condition',
  'no-control-regex',
  'typescript/consistent-type-definitions',
  'typescript/consistent-type-imports',
  'typescript/explicit-function-return-type',
  'typescript/no-explicit-any',
  'typescript/prefer-nullish-coalescing',
  ...Object.keys(oxlintResolvedConfig.rules ?? {}).filter((name) => name.startsWith('unicorn/')),
];
oxlintResolvedConfig.overrides = [
  ...(oxlintResolvedConfig.overrides ?? []),
  { files: ['src/**'], rules: Object.fromEntries(upstreamStyleRules.map((name) => [name, 'off'])) },
];

// wbfy:start oxlint-export
module.exports = oxlintResolvedConfig;
// wbfy:end oxlint-export
