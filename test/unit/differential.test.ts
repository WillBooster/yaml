import { isDeepStrictEqual } from 'node:util';

import { expect, test } from 'vitest';
import * as YAML from 'yaml';
import * as upstreamLibrary from 'yaml-upstream';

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

test('parses random input like upstream', () => {
  const random = createRandom(1);
  let validCount = 0;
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
    const actual = readDocuments(YAML, source, options);
    if (expected.errors.length === 0) validCount++;
    const remainingErrors = [...actual.errors];
    const falseErrors: string[] = [];
    expected.errors = expected.errors.filter((error) => {
      const index = remainingErrors.indexOf(error);
      if (index === -1) falseErrors.push(error);
      else remainingErrors.splice(index, 1);
      return index !== -1;
    });
    if (falseErrors.length > 0) {
      // Upstream adds an empty map item before a flow collection key that follows an empty line or a comment.
      expect(falseErrors.join('\n')).toMatch(/^(?:IMPOSSIBLE|MISSING_CHAR Implicit map keys) /m);
      continue;
    }
    expect({ source, ...actual }).toEqual({ source, ...expected });
  }
  expect(validCount).toBeGreaterThan(2500);
}, 120_000);

test('writes parsed documents like upstream, unless that changes their value', () => {
  const random = createRandom(2);
  let comparedCount = 0;
  for (let i = 0; i < 20_000; i++) {
    const source = randomPieces(random, documentPieces, 12);
    const options = random.pick([{}, { indent: 4 }, { lineWidth: 20 }, { blockQuote: 'folded' }] as const);
    const expected = rewriteDocument(upstream, source, options);
    if (!expected?.keepsValue) continue;
    comparedCount++;
    expect({ source, ...rewriteDocument(YAML, source, options) }).toEqual({ source, ...expected });
  }
  expect(comparedCount).toBeGreaterThan(2000);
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
      .flatMap((document) => document.errors.map((error) => `${error.code} ${error.message}`))
      .toSorted(),
    values: documents.map((document) =>
      document.errors.length > 0 ? undefined : attempt(() => document.toJS(options))
    ),
    warnings: documents.flatMap((document) => document.warnings.map((warning) => warning.message)),
  };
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
