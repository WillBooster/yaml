## Maintenance Scope

This fork maintains parsing, stringifying, and comment- and formatting-preserving editing of YAML 1.1 and 1.2 with the API of `yaml` 2.x:

- Keep the exported names, options, node classes, node ranges, error codes, and types compatible with `yaml` 2.9.1. Dependents may get this package in place of `yaml` through package-manager overrides, so mark a commit that breaks any of them as breaking (`!`).
- Do not change how a valid document is interpreted, except to fix a confirmed violation of the YAML specification, with a failing test first. List every such change in `README.md`.
- `YAML.parse(YAML.stringify(value))` returns an equal value for any JSON value and any option.
- Parsing takes time linear in the input size, and input nested too deeply for the call stack gets a `RESOURCE_EXHAUSTION` error. Converting nested collection keys to an object is the exception: its time is quadratic in the depth at best, and it may throw a `RangeError`.
- Keep the package free of runtime dependencies, `eval`, and APIs specific to one runtime without a fallback. The published code targets ES2020.
- The command-line tool, the 1.x API, and the 3.x API are out of scope.

## Upstream Code

- `src/` and `test/unit/upstream/` come from [eemeli/yaml](https://github.com/eemeli/yaml) and keep its code style (Prettier, no semicolons, comments), so that upstream patches apply. Do not reformat or restructure them, and keep changes small. This takes precedence over the coding style rules of this file.
- `Lexer` and `Parser` have plain methods that push to `this.tokens` where upstream has generators. When porting a patch to them, turn `yield` into a push and `yield*` into a call.
- Never delete or weaken a test in `test/unit/upstream/`. Correct an expectation only if it contradicts the YAML specification or the parser itself. Put tests of this fork directly in `test/unit/`.
- `test/fixtures/yaml-test-suite` and `test/fixtures/json-test-suite` are submodules of third-party test data under their own licenses. Never publish them to npm.

## Porting Upstream Changes

Last reviewed upstream commit: `528ef30d6ded4bd9f2c3521b670eb2b29d503c5c` (2026-09-22, after `v3.0.0-2`).

1. Read the [security advisories](https://github.com/eemeli/yaml/security/advisories) and [releases](https://github.com/eemeli/yaml/releases), and list the commits after the last reviewed one on `main` and `v2` (`git log --oneline <commit>..origin/main -- src tests`).
2. For each security or bug fix, reproduce the problem in this fork first, because `main` holds the redesigned 3.x API. Skip a fix whose problem does not occur here.
3. Port the fix and its tests in one `fix:` commit per upstream change. Cite the upstream commit as `eemeli/yaml@<sha>` in the commit message, and keep its author with a `Co-authored-by` trailer if most of the code is theirs.
4. Port a security fix at once and alone, so that it is released as a patch.
5. Update the last reviewed commit above, also if nothing was ported.
