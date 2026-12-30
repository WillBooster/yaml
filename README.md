# @willbooster/yaml

[![npm version](https://img.shields.io/npm/v/@willbooster/yaml.svg)](https://www.npmjs.com/package/@willbooster/yaml)
[![license](https://img.shields.io/npm/l/@willbooster/yaml.svg)](https://www.npmjs.com/package/@willbooster/yaml)
[![Test](https://github.com/WillBooster/yaml/actions/workflows/test.yml/badge.svg)](https://github.com/WillBooster/yaml/actions/workflows/test.yml)
[![semantic-release](https://img.shields.io/badge/%20%20%F0%9F%93%A6%F0%9F%9A%80-semantic--release-e10079.svg)](https://github.com/semantic-release/semantic-release)
[![wbfy](https://img.shields.io/badge/wbfy-22.16.3-1e90ff.svg)](https://github.com/WillBooster/shared/tree/main/packages/wbfy)

YAML 1.1 and 1.2 parser and stringifier for JavaScript, forked from
[eemeli/yaml](https://github.com/eemeli/yaml) 2.9.1. We are grateful to its author, Eemeli Aro, and its contributors.
This is not an official release of that project.

This fork keeps the API of `yaml` 2.x. It fixes data that changes when it is written and read back, reports malformed input
that `yaml` accepts, and needs less time and memory.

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

### Parsing string-keyed data

Use `parseStringKeyedTree(source)` for a single document of scalar values, arrays and objects.
It uses the core schema even with a YAML 1.1 directive, keeps `<<` as a literal key and rejects parser diagnostics.
It accepts explicit whole-number floats and binary or signed radix integers. For example, `!!int 0b10` is 2,
while untagged `0b10` stays a string. By default, overflowing numbers resolve to infinity.

Use `parseStringKeyedTreePreservingOverflow(source)` to keep the original text of overflowing
numbers such as `12e345`. With this option an explicit numeric tag on an overflowing value causes an error.
YAML infinities such as `.inf` and `-.inf` still resolve to numbers. This reader also accepts anchors and
aliases ending in a colon, such as `&Menu:` and `*Menu:`. The colon is part of the name. Other parser
diagnostics still cause an error.

Each resolved scalar key becomes its JavaScript string name.
A collection key or two keys with the same name, such as `01` and `"1"`, cause an error.

Aliases expand to independent copies. Circular or unresolved references fail. The expanded tree is limited to
the larger of 100,000 value nodes and 16 times the input length in UTF-16 code units.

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
- With YAML 1.1, a `Uint8Array` that covers a part of its buffer writes only that part as `!!binary`, also if the line
  width leaves no room for it.
- With YAML 1.1, numbers with an exponent are written like `1.0e+21`, as `1e+21` is a string there.
- Quoted strings that start beyond the line width no longer contain the word `undefined`.
- Characters that YAML does not consider printable are escaped.
- Collections as keys, and their values, are aligned with any `indent`.
- Empty items of a flow sequence are written as `null`, and a collection with a scalar tag like `!!str` keeps its contents.
- Tags keep characters that a URI must escape, and an anchor may contain a non-breaking space.
- Empty lines after an empty value or item keep their place, and writing a document again adds no more of them.
- Comments before or after the tag or anchor of a block collection at the root stay there, instead of changing places each
  time.
- An empty sequence item and its comment have one space between them, as in `- # comment`.
- Comments no longer get a `#` or spaces inserted after a Unicode line or paragraph separator.

Fixed when reading:

- Literal and folded blocks keep spaces beyond an explicit indentation indicator. Four spaces on a line under
  `gap: |2-` or `gap: >2-` yield two spaces. A final padding line without a line break stays unterminated with clip or keep.

- A flow collection is accepted as a block map key after an empty line or a comment.
- YAML 1.1 timestamps accept offsets below an hour, like `+00:15`, and years below 100.
- In YAML 1.1, `1e3`, `1.5e3`, `.`, and `08` are strings, as a float needs a `.` and a signed exponent, and no decimal
  integer starts with `0`.
- A carriage return without a line feed is a line break. The tokens of the CST have a line feed in its place.
- A tab may come before the only scalar of a document.
- `directives` has an effect in `toStringDefaults`, too.
- Input parsed in chunks by `Parser` and `Lexer` gives the same tokens as the whole.
- `LineCounter` counts the lines within text that is an error.
- Changing a clone of an `!!omap` no longer changes the original.

Reported as errors, as the YAML specification requires:

- Content after an explicit key without a `:`, as in `? a\n- b`, which `yaml` drops silently.
- C0 control characters (U+0000 to U+001F, except for tabs and line breaks) that are not escaped, unless `strict` is
  `false`.
- Repeated `%YAML` directives, repeated handles of `%TAG` directives, and directives that no document follows.

Faster:

- Compared with version 1.0.0 of this package in Node.js, parsing configuration files and lockfiles takes about half of the
  time, and writing them about 70%. Long block scalars take about 80% to parse, and as long as before to write.
- In exchange, writing takes up to 25% longer in Node.js if most strings of a document need quotes, or if a comment follows
  its contents.
- A parsed document holds less memory.
- A string from the source, such as a value, comment, or error message, no longer keeps the whole source in memory, but at
  most 1,024 characters around it.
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

For `parse()` and `document.toJS()`, `maxAliasCount` controls alias expansion and defaults to 100.
`parseStringKeyedTree()` uses the fixed expanded-tree budget described above.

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
