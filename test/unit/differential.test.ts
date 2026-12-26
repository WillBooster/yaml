import { isDeepStrictEqual } from 'node:util';

import { expect, test } from 'vitest';
import * as YAML from 'yaml';
import * as upstreamLibrary from 'yaml-upstream';

import { mayMatchBuiltinTag } from '../../src/schema/tags.ts';
import { createRandom, type Random } from '../helpers/random.ts';

const upstream = upstreamLibrary as unknown as typeof YAML;

const documentPieces = [
  '- ',
  '? ',
  ': ',
  ', ',
  '[',
  ']',
  '{',
  '}',
  '"',
  "'",
  '|',
  '>',
  '|+',
  '>-',
  '|2',
  '#',
  ' # c',
  '\n#c\n',
  '&a ',
  '*a',
  '&b ',
  '*b ',
  '!!str ',
  '!!set ',
  '!t ',
  '<<: *a',
  '---\n',
  '...\n',
  '%YAML 1.1\n',
  '\n',
  '\n',
  '\n',
  '\n  ',
  '\n  ',
  '\n    ',
  '\n\n',
  '\r\n',
  ' ',
  '	',
  '\\',
  String.raw`\n`,
  String.raw`\x41`,
  'a',
  'b',
  'a: ',
  'b: ',
  'a: 1\n',
  '- a\n',
  '- b: 1\n',
  'null',
  'true',
  '1',
  '0x1F',
  '-.5',
  '1e3 ',
  '.nan',
  '~',
  '2001-12-14',
  '1:30',
  'yes',
  'é',
  '😀',
  '\u2028',
  '\0',
].flat();

const stringPieces = [
  ' ',
  ' ',
  '  ',
  '	',
  '\n',
  '\n',
  '\n\n',
  '\r',
  'a',
  'b',
  'word',
  'longer words here',
  'é',
  '😀',
  ':',
  '#',
  '-',
  '?',
  '"',
  "'",
  '\\',
  '%',
  '---',
  '...',
  '{',
  '[',
  ',',
  '|',
  '>',
  '&',
  '*',
  '!',
  '~',
  'null',
  '1',
  '\0',
  '',
  '\u2028',
  '\uD800',
].flat();

const stringifyOptions = [
  {},
  { indent: 1 },
  { indent: 4 },
  { indentSeq: false },
  { blockQuote: 'folded', lineWidth: 20 },
  { blockQuote: 'literal', indent: 3 },
  { blockQuote: false },
  { collectionStyle: 'flow' },
  { defaultStringType: 'QUOTE_DOUBLE', lineWidth: 20, doubleQuotedMinMultiLineLength: 0 },
  { defaultStringType: 'QUOTE_SINGLE', lineWidth: 20 },
  { lineWidth: 10, minContentWidth: 0 },
  { lineWidth: 0 },
  { version: '1.1' },
] satisfies (YAML.ToStringOptions & YAML.DocumentOptions)[] as (YAML.ToStringOptions & YAML.DocumentOptions)[];

/** Upstream adds an empty map item before a flow collection key that follows an empty line or a comment. */
const itemSplitErrors =
  /IMPOSSIBLE Map comment with trailing content|MISSING_CHAR Implicit map keys need to be followed by map values/;

/** Errors that upstream reports where the YAML specification has none, or in addition to others. */
const knownFalseErrors = new RegExp(
  [
    itemSplitErrors.source,
    // A tab before a document's only scalar is white space rather than indentation.
    'TAB_AS_INDENT Tabs are not allowed as indentation',
  ].join('|')
);

/** Errors that upstream reports in addition to `itemSplitErrors`, as it takes the rest of the item for another one. */
const consequentErrors = new RegExp(
  ['DUPLICATE_KEY Map keys must be unique', 'MULTILINE_IMPLICIT_KEY Implicit keys need to be on a single line'].join(
    '|'
  )
);

/** Errors that upstream misses. */
const knownMissedErrors = new RegExp(
  [
    'MISSING_CHAR Missing : between an explicit map key and its value',
    'MISSING_CHAR Missing directives-end indicator line',
    String.raw`UNEXPECTED_TOKEN Control character \\x00 must be escaped`,
    'BAD_DIRECTIVE The %YAML directive must be given at most once',
  ].join('|')
);

/** What upstream reads as a number, but YAML 1.1 as a string: `1e3`, `1.5e3`, `.`, and `08`. */
const falseYaml11Number = /\d[eE]\d|(?<![\d_.])\d[\d_]*[eE]|(?<![\d.])\.(?![\d.])|(?<![\d.])0\d*[89]/u;

// These seeded documents have content spaces that upstream incorrectly drops.
const paddingValues = new Map<string, unknown>([
  ['a: >1\n\n\n    ', new Map([['a', '\n\n   ']])],
  ['\n#c\n|2\n    ', '  '],
  ['b: |2\n    ', { b: '  ' }],
  ['|2\r\n\n    ', '\n  '],
  [' # ctrue- a\n|2 \n    \n    ', '  \n  '],
]);

test('plain scalars that no built-in tag may match match none', () => {
  // oxlint-disable-next-line typescript/no-misused-spread -- The string is ASCII only.
  const characters = [...'aeflnorstuxyzAEFNOTUY0189 .:+-_~=<'];
  const words = ['null', 'false', '.inf', '.NaN', '-.Inf', '0x1f', '0o17', '0b11', '1:30', '2001-01-01', '1.5e+3'];
  const sources = new Set(['', ...words, ...words.map((word) => word.toUpperCase())]);
  for (const a of characters)
    for (const b of ['', ...characters]) for (const c of ['', ...characters]) sources.add(a + b + c);
  for (const schema of ['core', 'yaml-1.1'] as const) {
    const { tags } = new YAML.Schema({ merge: true, schema });
    for (const source of sources) {
      if (mayMatchBuiltinTag(source)) continue;
      expect(tags.filter((tag) => tag.default && tag.test?.test(source))).toEqual([]);
    }
  }
});

test('parses random input like upstream', () => {
  const random = createRandom(1);
  let validCount = 0;
  let collectionKeyCount = 0;
  for (let i = 0; i < 20_000; i++) {
    const source = randomPieces(random, documentPieces, 16);
    const options = random.pick([
      {},
      { version: '1.1' },
      { merge: true },
      { mapAsMap: true },
      { strict: false },
    ] as const);
    const expected = readDocuments(upstream, source, options);
    if (paddingValues.has(source)) expected.values = [{ value: paddingValues.get(source) }];
    const actual = readDocuments(YAML, source, options);
    if (paddingValues.has(source)) expect(actual).toEqual(expected);
    if (expected.errors.length === 0) validCount++;
    const falseErrors = subtract(expected.errors, actual.errors);
    const missedErrors = subtract(actual.errors, expected.errors);
    const splitDocuments = new Set(
      falseErrors.filter((error) => itemSplitErrors.test(error)).map((error) => error.split(':')[0])
    );
    expect({
      source,
      falseErrors: falseErrors.filter(
        (error) =>
          !knownFalseErrors.test(error) && !(consequentErrors.test(error) && splitDocuments.has(error.split(':')[0]))
      ),
      missedErrors: missedErrors.filter((error) => !knownMissedErrors.test(error)),
    }).toEqual({ source, falseErrors: [], missedErrors: [] });
    if (falseErrors.length > 0 || missedErrors.length > 0) continue;
    if (!isDeepStrictEqual(actual.values, expected.values)) {
      if (falseYaml11Number.test(source) && (options.version === '1.1' || source.includes('%YAML 1.1'))) continue;
      // The string for a collection as an object key includes its comments, which may belong to another node.
      collectionKeyCount++;
      const mapOptions = { ...options, mapAsMap: true };
      expect({ source, ...readDocuments(YAML, source, mapOptions) }).toEqual({
        source,
        ...readDocuments(upstream, source, mapOptions),
      });
      continue;
    }
    expect({ source, ...actual }).toEqual({ source, ...expected });
  }
  expect(validCount).toBeGreaterThan(2500);
  expect(collectionKeyCount).toBeLessThan(20);
}, 120_000);

test('tokens keep their source, and do not depend on how the input is split', () => {
  const random = createRandom(4);
  for (let i = 0; i < 10_000; i++) {
    const source = randomPieces(random, [...documentPieces, '\r'], 16);
    const tokens = [...new YAML.Parser().parse(source)];
    const parser = new YAML.Parser();
    const chunkedTokens: YAML.CST.Token[] = [];
    for (let start = 0; start < source.length;) {
      const end = start + 1 + random.int(5);
      chunkedTokens.push(...parser.parse(source.slice(start, end), true));
      start = end;
    }
    chunkedTokens.push(...parser.parse(''));
    expect({ source, tokens: chunkedTokens }).toEqual({ source, tokens });

    if (readDocuments(YAML, source, {}).errors.length > 0) continue;
    const tokenSource = tokens.map((token) => YAML.CST.stringify(token)).join('');
    expect(tokenSource).toBe(source.replaceAll(/\r(?!\n)/gu, '\n'));
  }
}, 120_000);

test('writes parsed documents like upstream, unless that changes their value', () => {
  const random = createRandom(2);
  let comparedCount = 0;
  let changedSpaceCount = 0;
  for (let i = 0; i < 20_000; i++) {
    const source = randomPieces(random, documentPieces, 12);
    const options = random.pick([{}, { indent: 4 }, { lineWidth: 20 }, { blockQuote: 'folded' }] as const);
    const expected = rewriteDocument(upstream, source, options);
    if (!expected?.keepsValue) continue;
    // Upstream may write a document differently each time, e.g. with ever more empty lines.
    if (rewriteDocument(upstream, expected.output, options)?.output !== expected.output) continue;
    comparedCount++;
    const actual = rewriteDocument(YAML, source, options);
    if (paddingValues.has(source)) {
      if (!actual) throw new Error('Expected a document for the padding example');
      const output = YAML.parseDocument(actual.output);
      expect(output.toJS()).toEqual(paddingValues.get(source));
      expect(output.contents?.commentBefore).toBe(YAML.parseDocument(source).contents?.commentBefore);
      expect(actual.keepsValue).toBe(true);
      continue;
    }
    if (isDeepStrictEqual(actual, expected)) continue;
    if (!actual) {
      const { errors } = YAML.parseDocument(source, { logLevel: 'silent' });
      const messages = errors.map((error) => `${error.code} ${error.message}`);
      expect(messages).not.toEqual([]);
      expect(messages.filter((message) => !knownMissedErrors.test(message))).toEqual([]);
      continue;
    }
    // Upstream loses the empty lines around some empty nodes, and adds some to an empty document.
    changedSpaceCount++;
    // Upstream moves comments between an anchor or tag of the root collection and its first item.
    const movesComment = /^(?:---\s+)?[&!].*\n\s*#/mu.test(source);
    const normalize = (output: string): string[] => {
      const words = output.trim().split(/\s+/u);
      return movesComment ? words.toSorted() : words;
    };
    expect({ source, keepsValue: actual.keepsValue, output: normalize(actual.output) }).toEqual({
      source,
      keepsValue: true,
      output: normalize(expected.output),
    });
  }
  expect(comparedCount).toBeGreaterThan(2000);
  expect(changedSpaceCount).toBeLessThan(comparedCount / 20);
}, 120_000);

test('writes values that parse back, and like upstream if that did so', () => {
  const random = createRandom(3);
  let comparedCount = 0;
  for (let i = 0; i < 20_000; i++) {
    const value = randomValue(random, 3);
    const options = random.pick(stringifyOptions);
    const output = YAML.stringify(value, options);
    expect({ output, options, value: YAML.parse(output, options) }).toEqual({ output, options, value });
    const expected = upstream.stringify(value, options);
    // Upstream may start a line of a quoted string with a document marker, which YAML forbids.
    if (/^(?:---|\.\.\.)\s/m.test(expected)) continue;
    // Upstream writes some multiline strings as block scalars even if flow style is requested.
    if (options.collectionStyle === 'flow' && typeof value === 'string') continue;
    if (!isDeepStrictEqual(attempt(() => upstream.parse(expected, options)).value, value)) continue;
    // Upstream writes numbers that are strings in YAML 1.1.
    if (options.version === '1.1' && /\de[+-]/u.test(expected)) continue;
    // Upstream writes some characters as is that are not printable in YAML, or a line break in YAML 1.1.
    if (/[\u007F-\u009F]/u.test(expected)) continue;
    comparedCount++;
    expect(output).toBe(expected);
  }
  expect(comparedCount).toBeGreaterThan(15_000);
}, 120_000);

function readDocuments(
  library: Pick<typeof YAML, 'parseAllDocuments'>,
  source: string,
  options: YAML.ParseOptions & YAML.DocumentOptions & YAML.SchemaOptions & YAML.ToJSOptions
): { errors: string[]; values: unknown[]; warnings: string[] } {
  const documents = [...library.parseAllDocuments(source, { ...options, logLevel: 'silent' })];
  return {
    errors: documents
      // Upstream miscounts some lines, and reports some positions around an empty node differently.
      .flatMap((document, i) =>
        document.errors.map((error) => `${i}: ${error.code} ${withoutPosition(error.message, source)}`)
      )
      .toSorted(),
    values: documents.map((document) =>
      document.errors.length > 0 ? undefined : attempt(() => document.toJS(options))
    ),
    warnings: documents.flatMap((document) => document.warnings.map((warning) => withoutPosition(warning.message))),
  };
}

function withoutPosition(message: string, source = ''): string {
  // Preserved block padding can appear in the quoted payload of an unexpected scalar token.
  if (message.startsWith('Unexpected scalar token in YAML stream:') && /[|>][1-9]/u.test(source)) {
    message = message.replace(/\\n +"/u, String.raw`\n"`);
  }
  return message.replace(/ at line \d+, column \d+:.*/su, '');
}

/** Returns the items of `list` that are not in `other`, which may contain an item several times. */
function subtract(list: readonly string[], other: readonly string[]): string[] {
  const remaining = [...other];
  return list.filter((item) => {
    const index = remaining.indexOf(item);
    if (index !== -1) remaining.splice(index, 1);
    return index === -1;
  });
}

function rewriteDocument(
  library: Pick<typeof YAML, 'parseDocument'>,
  source: string,
  options: YAML.ToStringOptions
): { keepsValue: boolean; output: string } | undefined {
  const document = library.parseDocument(source, { logLevel: 'silent' });
  if (document.errors.length > 0) return;
  const { value: output } = attempt(() => document.toString(options));
  if (output === undefined) return;
  const reparsed = library.parseDocument(output, { logLevel: 'silent' });
  const keepsValue =
    reparsed.errors.length === 0 &&
    isDeepStrictEqual(
      attempt(() => reparsed.toJS()),
      attempt(() => document.toJS())
    );
  return { keepsValue, output };
}

function attempt<T>(run: () => T): { error?: string; value?: T } {
  try {
    return { value: run() };
  } catch (error) {
    return { error: String(error) };
  }
}

function randomValue(random: Random, depth: number): unknown {
  const kind = random.int(depth > 0 ? 10 : 6);
  if (kind < 4) return randomPieces(random, stringPieces, random.chance(0.2) ? 30 : 6);
  // oxlint-disable-next-line unicorn/no-null -- YAML has null.
  if (kind === 4) return random.pick([null, true, false, '', 0, -1.5, 1e21, 123_456_789]);
  if (kind === 5) return random.pick([[], {}]);
  const items = Array.from({ length: random.int(4) }, () => randomValue(random, depth - 1));
  if (kind < 8) return items;
  return Object.fromEntries(items.map((item) => [randomPieces(random, stringPieces, 4), item]));
}

function randomPieces(random: Random, pieces: readonly string[], maxCount: number): string {
  return Array.from({ length: random.int(maxCount) }, () => random.pick(pieces)).join('');
}
