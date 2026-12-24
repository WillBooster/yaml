import { describe, expect, test } from 'vitest';
import * as YAML from 'yaml';

describe('strings keep their value when written', () => {
  test.each([
    ['leading spaces at the root (`eemeli/yaml#692`)', '  a\n  b', {}],
    ['leading spaces after an empty line at the root', '\n  a\nb\n', {}],
    ['a folded string with leading spaces', '  a\nb c\n', { blockQuote: 'folded' }],
    ['a long first line with leading spaces', `  ${'word '.repeat(30)}end\nb`, {}],
    ['a whitespace-only line in a folded string', '  a\n \n\nb', { blockQuote: 'folded' }],
    ['a line separator in a folded string', '\ta\u2028\nb', { blockQuote: 'folded' }],
    ['a single space as a block scalar', ' ', { defaultStringType: 'BLOCK_LITERAL' }],
    ['spaces before the only line break', ' \n', {}],
    ['a byte order mark (`eemeli/yaml#759`)', '\uFEFF0', {}],
    ['a colon before a line break in flow style', 'a:\nb', { collectionStyle: 'flow' }],
    ['a dash before a line break in flow style', '-\nb', { collectionStyle: 'flow' }],
    ['a document marker where a line is folded', `${'word '.repeat(16)}--- ${'word '.repeat(5)}end`, {}],
    [
      'a space between line breaks',
      'a\n \nb',
      { defaultStringType: 'QUOTE_DOUBLE', doubleQuotedMinMultiLineLength: 0 },
    ],
    ['an escape after folded spaces', 'aa bb{  \u0001\u0002', { lineWidth: 10, minContentWidth: 0 }],
  ] as [string, string, YAML.ToStringOptions][])('%s', (_name, value, options) => {
    expect(YAML.parse(YAML.stringify(value, options))).toBe(value);
    const collection = { key: value, list: [value, { nested: value }] };
    expect(YAML.parse(YAML.stringify(collection, options))).toEqual(collection);
  });

  test.each([1, 3, 4, 8, 12])('leading spaces with an indent of %d (`eemeli/yaml#733`)', (indent) => {
    const value = { a: '  b\nc\n', d: { e: ' f\ng', h: ['  i\nj'] } };
    for (const indentSeq of [true, false])
      expect(YAML.parse(YAML.stringify(value, { indent, indentSeq }))).toEqual(value);
  });

  test('a block scalar in a deeply indented position', () => {
    let value: unknown = `\n${'word '.repeat(10)}end`;
    for (let i = 0; i < 40; i++) value = { a: value };
    expect(YAML.parse(YAML.stringify(value, { blockQuote: 'folded' }))).toEqual(value);
  });
});

test.each(['|5\n#c\n', '| #c\n', 'a: | #c\nb: 1\n', '- > #c\n- b\n'])(
  'the comment after the empty block scalar in %j stays a comment (`eemeli/yaml#687`)',
  (source) => {
    const document = YAML.parseDocument(source);
    const rewritten = YAML.parseDocument(document.toString());
    expect(rewritten.toJS()).toEqual(document.toJS());
    expect(rewritten.toString()).toMatch(/#c$/m);
  }
);

test.each(['1: 2\n\n[3]: 4', '1: 2\n# c\n[3]: 4', '1: 2\n\n{a: b}: 4'])(
  'a flow collection key is read after an empty line or a comment in %j (`eemeli/yaml#700`)',
  (source) => {
    const document = YAML.parseDocument(source);
    expect(document.errors).toEqual([]);
    expect(document.toJS({ mapAsMap: true }).size).toBe(2);
  }
);

test('a number out of range keeps its source (`eemeli/yaml#701`)', () => {
  expect(YAML.parseDocument('a: 61e9540\nb: -61e9540\nc: .inf\n').toString()).toBe(
    'a: 61e9540\nb: -61e9540\nc: .inf\n'
  );
  const document = YAML.parseDocument('a: 61e9540\n');
  document.set('a', -Infinity);
  expect(document.toString()).toBe('a: -.inf\n');
});

describe('YAML 1.1', () => {
  test.each([
    ['2001-12-15T02:59:43+00:15', '2001-12-15T02:44:43.000Z'],
    ['2001-12-15T02:59:43-00:15', '2001-12-15T03:14:43.000Z'],
    ['2001-12-14t21:59:43.10-05:00', '2001-12-15T02:59:43.100Z'],
    ['2001-12-14 21:59:43 -5', '2001-12-15T02:59:43.000Z'],
    ['0000-02-29', '0000-02-29T00:00:00.000Z'],
    ['0099-01-02', '0099-01-02T00:00:00.000Z'],
  ])('the timestamp %s is %s (`eemeli/yaml#751`, `eemeli/yaml#753`)', (source, expected) => {
    expect(YAML.parse(source, { version: '1.1' }).toISOString()).toBe(expected);
  });

  test('a view writes only its own bytes as binary (`eemeli/yaml#747`)', () => {
    const view = new Uint8Array([9, 9, 0, 1, 2, 255]).subarray(2);
    const parsed = YAML.parse(YAML.stringify(view, { version: '1.1' }), { version: '1.1' });
    expect([...parsed]).toEqual([0, 1, 2, 255]);
  });
});
