# @willbooster/yaml

[![Test](https://github.com/WillBooster/yaml/actions/workflows/test.yml/badge.svg)](https://github.com/WillBooster/yaml/actions/workflows/test.yml)
[![wbfy](https://img.shields.io/badge/wbfy-22.14.1-1e90ff.svg)](https://github.com/WillBooster/shared/tree/main/packages/wbfy)

YAML 1.1 and 1.2 parser and stringifier for JavaScript, forked from
[eemeli/yaml](https://github.com/eemeli/yaml) 2.9.1. We are grateful to its author, Eemeli Aro, and its contributors.
This is not an official release of that project.

This fork keeps the API of `yaml` 2.x and fixes strings that change when they are written and read back, and input that
takes quadratic time or worse.

## Usage

```js
import { parse, parseDocument, stringify } from '@willbooster/yaml';

parse('- a\n- b: 1\n'); // ['a', { b: 1 }]
stringify({ a: ['b', 'c'] }); // 'a:\n  - b\n  - c\n'

const document = parseDocument('a: 1 # kept\n');
document.set('a', 2);
String(document); // 'a: 2 # kept\n'
```

The [documentation of `yaml`](https://eemeli.org/yaml/) describes the whole API. The package has no dependencies, needs
no `eval`, and runs in Node.js, Bun, browsers, and Cloudflare Workers. Its types need TypeScript 5.0 or later.

## Differences from yaml 2.9.1

Removed:

- The `yaml` command. Use the original package as a command.

Fixed when writing:

- Strings that start with a space or an empty line keep their spaces at the document root and with any `indent`.
- Folded block scalars keep their line breaks around more-indented and whitespace-only lines.
- Strings made of only spaces, and strings with a byte order mark, are quoted where they would be lost.
- In flow style, strings with a `:`, `-`, or `?` before a line break are quoted.
- Long strings are no longer folded so that a line starts with a `---` or `...` marker, or within an escape.
- The comment of an empty block scalar, and one after it at the root, no longer become a part of the string.
- Numbers too large for JavaScript keep their source, like `61e9540`, instead of becoming `.inf`.
- With YAML 1.1, a `Uint8Array` that covers a part of its buffer writes only that part as `!!binary`.

Fixed when reading:

- A flow collection is accepted as a block map key after an empty line or a comment.
- YAML 1.1 timestamps accept offsets below an hour, like `+00:15`, and years below 100.

Faster:

- These take linear instead of quadratic time: checking for duplicate keys, resolving aliases, writing repeated objects,
  and reporting many errors on one line.
- Collections nested as keys of each other take quadratic instead of cubic time.
- The warning about a collection as an object key may quote the outer key where it quoted one nested in it.

## Support Scope

This fork maintains parsing, stringifying, and editing documents while keeping comments and formatting, for YAML 1.1 and
1.2 with the API of `yaml` 2.x. Valid documents keep their meaning: a change to how one is read is a new major version
unless it fixes a violation of the YAML specification. `parse()` and `parseDocument()` report input nested too deeply for
the call stack as an error with the code `RESOURCE_EXHAUSTION`; writing such data, or converting deeply nested collection
keys to an object, throws a `RangeError`.

Set `maxAliasCount` for the expansion of aliases, as in `yaml`; it is 100 by default.

## Migrating from yaml

Replace the package and the import specifier:

```sh
npm uninstall yaml
npm install @willbooster/yaml
```

```diff
-import { parse } from 'yaml';
+import { parse } from '@willbooster/yaml';
```

`@willbooster/yaml/util` replaces `yaml/util`. Do not pass nodes or documents created by one package to the other.

To also replace `yaml` in your dependencies, alias it in the `package.json` at the root of your project. npm and Bun read
`overrides`, Yarn reads `resolutions`, and pnpm reads `overrides` in `pnpm-workspace.yaml`:

```json
{
  "overrides": {
    "yaml": "npm:@willbooster/yaml@<version>"
  }
}
```

This also replaces `yaml` for dependencies that need the 1.x API or the `yaml` command, so check them first.

## Upstream Releases

We watch the releases, security advisories, and commits of eemeli/yaml. Security fixes that affect this fork are ported
as patch releases, and other fixes for the 2.x API after review. The 3.x API is not followed.
[AGENTS_EXTRA.md](AGENTS_EXTRA.md) describes the procedure and records the last reviewed commit.

## Development

Run `mise install`, `git submodule update --init`, and `bun install`, then `bun run verify` and `bun run test`.

## License

[ISC](LICENSE), as the original.
