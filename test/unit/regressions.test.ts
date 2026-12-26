import { setFlagsFromString } from 'node:v8';
import { runInNewContext } from 'node:vm';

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

  test('a quoted string that starts beyond the line width', () => {
    const value = [['a b', { 'c d': '  "' }]];
    for (const lineWidth of [3, 4, 5, 6])
      expect(
        YAML.parse(
          YAML.stringify(value, {
            defaultStringType: 'QUOTE_DOUBLE',
            lineWidth,
            minContentWidth: 2,
          })
        )
      ).toEqual(value);
  });

  test('a block scalar in a deeply indented position', () => {
    let value: unknown = `\n${'word '.repeat(10)}end`;
    for (let i = 0; i < 40; i++) value = { a: value };
    expect(YAML.parse(YAML.stringify(value, { blockQuote: 'folded' }))).toEqual(value);
  });
});

test.each([1, 2, 3, 4, 9])('collections as keys and their values are aligned with an indent of %d', (indent) => {
  const collection = { a: 1, b: ['x', { c: 2, d: 3 }] };
  const value = new Map<unknown, unknown>([
    [collection, collection],
    [['x', 'y'], new Map([[collection, ['x', 'y']]])],
  ]);
  const document = new YAML.Document([value]);
  for (const indentSeq of [true, false]) {
    const output = document.toString({ indent, indentSeq });
    expect(YAML.parseDocument(output).toJSON()).toEqual(document.toJSON());
  }
});

test('an empty key after a key without a value stays a key', () => {
  const source = '? - a\n? \n: b\nc: d\n';
  const document = YAML.parseDocument(source);
  expect(document.toJS({ mapAsMap: true }).size).toBe(3);
  expect(document.toString()).toBe(source);
});

test.each([':foo', ':\u00A0foo'])('the key %j after a key without a value is no empty key', (key) => {
  const source = `? - a\n${key}: x\n`;
  expect(YAML.parseDocument(source).toString()).toBe(source);
});

test('an empty key after an explicit key with an empty value belongs to the same map', () => {
  const source = '? - a\n:\n: b\n';
  const document = YAML.parseDocument(source);
  expect(document.toJS({ mapAsMap: true }).size).toBe(2);
  expect(document.toString()).toBe(source);
});

test('a sequence that became empty is still indented without indentSeq', () => {
  const document = YAML.parseDocument('a:\n\n  - 1\n');
  document.deleteIn(['a', 0]);
  expect(YAML.parse(document.toString({ indentSeq: false }))).toEqual({ a: [] });
});

test.each([1, 2, 3, 4])('collections after a long key are aligned with an indent of %d', (indent) => {
  const key = 'a'.repeat(1025);
  for (const value of [{ [key]: [1, 2] }, { [key]: { c: 1, d: [2] } }])
    expect(YAML.parse(YAML.stringify(value, { indent }))).toEqual(value);
});

test('binary data is written with any line width', () => {
  const value = { a: Buffer.from('some binary data'), b: Buffer.alloc(0) };
  for (const lineWidth of [0, 5, 80]) {
    const options = { lineWidth, minContentWidth: 0, version: '1.1' } as const;
    expect(YAML.parse(YAML.stringify(value, options), options)).toEqual(value);
  }
});

test('the test of a built-in tag may be replaced', () => {
  const tag = new YAML.Schema({ schema: 'core' }).tags.find((tag) => tag.tag === 'tag:yaml.org,2002:bool');
  const boolTag = tag as YAML.ScalarTag;
  const originalTest = boolTag.test;
  boolTag.test = /^(?:true|enabled)$/;
  try {
    expect(YAML.parse('enabled')).toBe(false);
    expect(YAML.stringify('enabled')).toBe('"enabled"\n');
  } finally {
    boolTag.test = originalTest;
  }
});

test('the resolver of the string tag may be replaced', () => {
  const stringTag = new YAML.Schema({ schema: 'core' }).tags.find((tag) => tag.tag === 'tag:yaml.org,2002:str');
  const tag = stringTag as YAML.ScalarTag;
  const originalResolve = tag.resolve;
  tag.resolve = (value) => value.toUpperCase();
  try {
    expect(YAML.parse('- !!str a\n- "b"\n- c\n')).toEqual(['A', 'B', 'C']);
  } finally {
    tag.resolve = originalResolve;
  }
});

test('looking up a key does not read properties of other keys', () => {
  const map = new YAML.YAMLMap();
  const key = {
    get value() {
      throw new Error('unavailable');
    },
  };
  map.set(key, 1);
  expect(map.has('x')).toBe(false);
  expect(map.get(key)).toBe(1);
});

test('negative zero keeps its sign in the JSON schema', () => {
  expect(YAML.parse(YAML.stringify(-0, { schema: 'json' }), { schema: 'json' })).toBe(-0);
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

  test.each(['3E0', '1e3', '1.5e3', '.', '+.', '._', '08'])('%s is a string (`eemeli/yaml#735`)', (source) => {
    expect(YAML.parse(source, { version: '1.1' })).toBe(source);
  });

  test.each([
    [1e21, '1.0e+21\n'],
    [-2e-7, '-2.0e-7\n'],
    [1.5e300, '1.5e+300\n'],
  ])('the number %d is written as a float', (value, expected) => {
    expect(YAML.stringify(value, { version: '1.1' })).toBe(expected);
    expect(YAML.parse(expected, { version: '1.1' })).toBe(value);
  });

  test.each(['0x_', '0b_', '0_'])('%s is zero, also as a bigint', (source) => {
    expect(YAML.parse(source, { version: '1.1' })).toBe(0);
    expect(YAML.parse(source, { intAsBigInt: true, version: '1.1' })).toBe(0n);
  });

  test('editing a clone of an ordered map leaves the original as is', () => {
    const document = YAML.parseDocument('!!omap\n- a: 1\n', { version: '1.1' });
    const clone = document.clone();
    clone.set('b', 2);
    expect(document.toString()).toBe('!!omap\n- a: 1\n');
    expect(clone.toString()).toBe('!!omap\n- a: 1\n- b: 2\n');
    document.setIn(['c', 'd'], 3);
    expect(document.getIn(['c', 'd'])).toBe(3);
  });

  test('a clone of an ordered map keeps the methods that users have replaced', () => {
    const document = YAML.parseDocument<YAML.YAMLMap>('!!omap\n- a: 1\n', { version: '1.1' });
    assert(document.contents);
    const other = document.clone();
    document.contents.has = (): boolean => false;
    document.contents.delete = other.contents!.delete;
    const clone = document.clone();
    clone.set('b', 2);
    clone.delete('a');
    expect([clone.has('a'), clone.get('b'), document.get('b')]).toEqual([false, 2, undefined]);
    expect([clone.get('a'), other.get('a')]).toEqual([1, undefined]);
  });

  test('an ordered map with a read-only method can be cloned', () => {
    const document = YAML.parseDocument<YAML.YAMLMap>('!!omap\n- a: 1\n', { version: '1.1' });
    Object.defineProperty(document.contents, 'set', { writable: false });
    const clone = document.clone();
    clone.set('b', 2);
    expect([document.has('b'), clone.has('b')]).toEqual([false, true]);
  });

  test('an ordered map can be changed after its items were replaced', () => {
    const document = YAML.parseDocument<YAML.YAMLMap>('!!omap\n- a: 1\n- b: 2\n', { version: '1.1' });
    document.contents!.items = document.contents!.items.slice(1);
    document.set('c', 3);
    expect(document.toString()).toBe('!!omap\n- b: 2\n- c: 3\n');
  });

  test('the methods of an ordered map work without the object', () => {
    const { contents } = YAML.parseDocument<YAML.YAMLMap>('!!omap\n- a: 1\n', { version: '1.1' });
    const { get, set } = contents!;
    set('b', 2);
    expect([get('a'), get('b')]).toEqual([1, 2]);
  });

  test('a key added to an ordered map comes last, also with sortMapEntries', () => {
    const document = YAML.parseDocument('!!omap\n- z: 1\n- b: 2\n', {
      sortMapEntries: true,
      version: '1.1',
    });
    document.set('a', 3);
    expect(document.toString()).toBe('!!omap\n- z: 1\n- b: 2\n- a: 3\n');
  });

  test('a view writes only its own bytes as binary (`eemeli/yaml#747`)', () => {
    const view = new Uint8Array([9, 9, 0, 1, 2, 255]).subarray(2);
    const parsed = YAML.parse(YAML.stringify(view, { version: '1.1' }), { version: '1.1' });
    expect([...parsed]).toEqual([0, 1, 2, 255]);
  });
});

describe('blank lines and comments keep their place when a document is written', () => {
  test.each([
    ['after an empty value (`eemeli/yaml#639`)', 'a:\n  b:\n\nc:\n'],
    ['after a nested empty value (`eemeli/yaml#717`)', '- a:\n\n- b\n'],
    ['after a comment that follows an empty value', 'a:\n  b:\n\n#c\nd: 1\n'],
    ['after an empty item', '- \n\n- b\n'],
    ['after a tagged empty value', '- a: !t ""\n\n- b\n'],
    ['after a kept block scalar', '|+ #c\n  a\n\n#d\n'],
    ['in an explicit document without contents', '---\n\n'],
    ['before an explicit empty key', '? \n'],
    ['after a kept block scalar and a comment', 'a: |+ #c\n  b\n\n#d\n'],
  ])('%s', (_name, source) => {
    expect(YAML.parseDocument(source).toString()).toBe(source);
  });

  test.each(['---\n', '--- #c\n#d\n', '#c\n...\n', '- a:\n\n\n    !!null\n- b\n', '? \n\nc:\n'])(
    'writing %j again changes nothing',
    (source) => {
      const output = YAML.parseDocument(source).toString();
      expect(YAML.parseDocument(output).toString()).toBe(output);
    }
  );

  test.each(['# a\u2028b\nk: 1\n', 'k: 1 # a\u2029b\n'])('a comment with a Unicode line separator in %j', (source) => {
    expect(YAML.parseDocument(source).toString()).toBe(source);
  });
});

describe('empty and mistagged nodes keep their value when written', () => {
  test('null items in flow style', () => {
    const document = YAML.parseDocument('- \n- "q"\n- \n');
    expect(document.toString({ collectionStyle: 'flow' })).toBe('[ null, "q", null ]\n');
  });

  test.each(['!!str\na: 1\n', '!!int [ 1 ]\n', 'k: !!null\n  - 1\n'])(
    'a scalar tag on a collection in %j',
    (source) => {
      const document = YAML.parseDocument(source, { logLevel: 'silent' });
      expect(YAML.parseDocument(document.toString(), { logLevel: 'silent' }).toJS()).toEqual(document.toJS());
    }
  );

  test('tags with characters that a URI must escape', () => {
    const document = YAML.parseDocument('%TAG !e! tag:example.com,2000:\n---\n- !e!a%20b x\n- !e!%C3%A9%25 y\n');
    const rewritten = YAML.parseDocument<YAML.YAMLSeq<YAML.Scalar>>(document.toString());
    expect(rewritten.errors).toEqual([]);
    expect(rewritten.contents?.items.map((item) => item.tag)).toEqual([
      'tag:example.com,2000:a b',
      'tag:example.com,2000:é%',
    ]);
  });

  test('characters that are not printable in YAML', () => {
    expect(YAML.stringify('a\u007F\u0085\u009F\uFFFE')).toBe(String.raw`"a\x7f\N\x9f\ufffe"` + '\n');
  });

  test('an anchor with a character that is a space only in JavaScript', () => {
    expect(YAML.parseDocument('&a\u00A0b 1\n').toString()).toBe('&a\u00A0b 1\n');
  });
});

describe('malformed input is reported', () => {
  test.each([
    ['content after an explicit key', '? a\n- b\n', 'MISSING_CHAR'],
    ['text after a commented explicit key', '? a # c\n  b\n', 'MISSING_CHAR'],
    ['a repeated %YAML directive', '%YAML 1.2\n%YAML 1.2\n---\n', 'BAD_DIRECTIVE'],
    ['a repeated %TAG handle', '%TAG !e! !a\n%TAG !e! !b\n---\n', 'BAD_DIRECTIVE'],
    ['a repeated default %TAG handle', '%TAG !! tag:yaml.org,2002:\n%TAG !! !b\n---\n', 'BAD_DIRECTIVE'],
    ['directives after the last document', 'a\n...\n%YAML 1.2\n', 'MISSING_CHAR'],
  ])('%s', (_name, source, code) => {
    expect(YAML.parseDocument(source).errors.map((error) => error.code)).toEqual([code]);
  });

  test('a control character in each document (`eemeli/yaml#703`)', () => {
    const source = 'a: "\u0000\u0001"\n---\nb\n---\n- \u001B[1m # \u0002\n';
    const documents = YAML.parseAllDocuments(source);
    expect(documents.map((document) => document.errors.map((error) => error.pos))).toEqual([[[4, 5]], [], [[20, 21]]]);
    expect(documents[0]?.errors[0]?.message).toContain('at line 1, column 5');
    expect(() => YAML.parse('\u0000')).toThrow(YAML.YAMLParseError);
    expect(YAML.parse('\u0000', { strict: false })).toBe('\u0000');
    expect(YAML.parse(String.raw`"\0\x1b" # é\u0085`)).toBe('\u0000\u001B');
  });

  test.each(['1.1', '1.2', 'next'] as const)(
    'a %%TAG handle once in each of several documents with YAML %s',
    (version) => {
      const documents = YAML.parseAllDocuments('%TAG !! !a\n--- a\n...\n%TAG !! !b\n--- b\n', {
        version,
      });
      expect(documents.flatMap((document) => document.errors)).toEqual([]);
    }
  );

  test('a %YAML directive once in each of several documents', () => {
    const documents = YAML.parseAllDocuments('%YAML 1.3\n--- a\n...\n%YAML 1.2\n--- b\n', {
      version: 'next',
    });
    expect(documents.flatMap((document) => document.errors)).toEqual([]);
  });

  test('directives without a document', () => {
    const documents = YAML.parseAllDocuments('%YAML 1.2\n');
    const errors = 'empty' in documents ? documents.errors : [];
    expect(errors.map(({ code, linePos }) => [code, linePos?.[0]])).toEqual([['MISSING_CHAR', { line: 2, col: 1 }]]);
  });
});

test.each([
  ['\t1', 1],
  ['--- # c\n\t|\n a\n', 'a\n'],
  // oxlint-disable-next-line unicorn/no-null -- YAML has null.
  ['\t', null],
  ['\t&a x', 'x'],
])('a tab before the scalar of the document %j is white space', (source, expected) => {
  expect(YAML.parse(source)).toBe(expected);
});

test.each([
  ['a: 1\rb: 2\r', { a: 1, b: 2 }],
  ['- a\r- |\r  b\r  c\r- "d\r  e"\r', ['a', 'b\nc\n', 'd e']],
  ['# c\ra: 1\r\nb: 2', { a: 1, b: 2 }],
])('a CR without an LF is a line break in %j', (source, expected) => {
  expect(YAML.parse(source)).toEqual(expected);
  const parser = new YAML.Parser();
  const tokens: YAML.CST.Token[] = [];
  for (const char of source) tokens.push(...parser.parse(char, true));
  tokens.push(...parser.parse(''));
  expect([...new YAML.Composer().compose(tokens)].map((document) => document.toJS())).toEqual([expected]);
});

test.each([
  ['a block scalar in a nested sequence (`eemeli/yaml#349`)', '-\n - |\n   a\n', {}],
  ['a flow collection', 'a: ["b"]\n', { inFlow: true }],
])('a multiline value set in the tokens of %s', (_name, source, context) => {
  const [token] = [...new YAML.Parser().parse(source)];
  YAML.CST.visit(token as YAML.CST.Document, ({ value }) => {
    if (YAML.CST.isScalar(value)) YAML.CST.setScalarValue(value, ' x\ny', context);
  });
  const document = YAML.parseDocument(YAML.CST.stringify(token!));
  expect(document.errors).toEqual([]);
  expect(JSON.stringify(document)).toContain(String.raw`" x\ny"`);
});

test.each(['---', '...', '--- x', '%a'])('%j set in the tokens of a root block scalar stays a string', (value) => {
  const [token] = [...new YAML.Parser().parse('|\n  a\n')];
  YAML.CST.setScalarValue((token as YAML.CST.Document).value!, value, { type: 'PLAIN' });
  expect(YAML.parse(YAML.CST.stringify(token!))).toBe(value);
});

test('a custom collection class may keep its array of items', () => {
  class FixedSeq extends YAML.YAMLSeq {
    constructor(schema?: YAML.Schema) {
      super(schema);
      Object.defineProperty(this, 'items', { writable: false });
    }
  }
  const tag = { collection: 'seq', nodeClass: FixedSeq, tag: '!fixed' } as const;
  expect(YAML.parse('!fixed [ a, b ]', { customTags: [tag] })).toEqual(['a', 'b']);
});

test('lines are counted within text that is an error', () => {
  const lineCounter = new YAML.LineCounter();
  YAML.parseDocument('*b "\n  x\n"\n', { lineCounter });
  expect(lineCounter.lineStarts).toEqual([0, 5, 9, 11]);
});

test.each([
  ['spaces before an indicator', '- a:\n    - b\n    - c\n'],
  ['an escaped single quote', "- 'it''s'\n- b\n"],
  ['a block scalar with an explicit indent', '- |2+\n    a\n   b\n\n- c\n'],
  ['a colon within a multiline scalar', 'a: b\n  c:d\n  e\nf: 1\n'],
  ['a document marker', 'a: |\n  b\n---\n- ---x\n'],
  ['an empty block scalar', 'a: |'],
])('input in chunks is parsed like the whole: %s', (_name, source) => {
  const expected = [...new YAML.Parser().parse(source)];
  for (let size = 1; size < 5; size++) {
    const parser = new YAML.Parser();
    const tokens: YAML.CST.Token[] = [];
    for (let i = 0; i < source.length; i += size) tokens.push(...parser.parse(source.slice(i, i + size), true));
    tokens.push(...parser.parse(''));
    expect(tokens).toEqual(expected);
  }
});

test.each([
  '# c\n!t\n- a\n',
  '# c\n&x\nk: a\n',
  '!t\n# c\n- a\n',
  '# c\n&x !t\n# d\n\n# e\nk: a\n',
  '---\n!t\n\n# c\n- a\n',
  '- # c\n- b\n',
  '- # c\n\n- b\n',
  '- \n  # c\n\n- b\n',
  '- - # c\n  - b\n',
  'a:\n  b:\n\n# c\n: b\n',
  'a: 1\n# c\n: b\n',
  'a:\n  b:\n    # c\n\n# d\n',
  'a:\n  - \n    # c\n\n# d\n',
  'a: |+\n  b\n\n# c\n',
  'a:\n  b:\n\n# c\n',
  'a: 1\n\n: b\n',
  'a:\n# c\nb: 1\n',
  '- \n# c\n- b\n',
  'a:\n  b:\n# c\nd: 1\n',
  '- a\n# c\n- \n\n- b\n',
  '- a\n# c\n- # d\n\n- b\n',
  '- a\n\n# c\n- # d\n\n- b\n',
  '- a\n\n# c\n- \n\n- b\n',
  'a:\n  b:\n  # c\nd: 1\n',
  'a:\n  - \n  # c\nb: 1\n',
  'a:\n  b:\n  # c\n',
  'a:\n  b:\n  # c\n...\n',
  'a:\n  - \n  # c\n...\n',
  'a:\n  b:\n\n# c\n&k : b\n',
  'a: 1\n# c\n!!null : b\n',
  '---\n\n: two\n',
  'a: 1\n# c\n? &k # d\n:\n  b\n',
  '? # c\n:\n  b\n',
])('the comments of %j stay where they are', (source) => {
  expect(YAML.parseDocument(source, { logLevel: 'silent' }).toString()).toBe(source);
});

test.each(['a:\n  b:\n    # c\n\n# d\n---\ne: 1\n', '- \n  # c\n\n# d\n---\ne\n'])(
  'the comments before a document marker in %j stay where they are',
  (source) => {
    expect(YAML.parseAllDocuments(source).map(String).join('')).toBe(source);
  }
);

test.each([
  ['---\n?\n\n: b\n', '---\n\n: b\n'],
  ['a:\n  ?\n\n  : b\n', 'a:\n\n  : b\n'],
])('an empty line after the first explicit key in %j is kept', (source, expected) => {
  expect(YAML.parseDocument(source).toString()).toBe(expected);
  expect(YAML.parseDocument(expected).toString()).toBe(expected);
});

test.each(['a:\n\n# d\n', 'a:\r\n  b:\r\n\r\n# d\r\n', '- \n\n# d\n'])(
  'the range of %j covers the source',
  (source) => {
    expect(YAML.parseDocument(source).range[2]).toBe(source.length);
  }
);

test('a comment after a sequence with the indent of its key belongs to the next key', () => {
  const document = YAML.parseDocument('k:\n  a:\n  - \n\n  # x\n  b: 1\n');
  expect(document.toString({ indentSeq: false })).toBe('k:\n  a:\n  - \n\n  # x\n  b: 1\n');
  expect(document.toString()).toBe('k:\n  a:\n    - \n\n  # x\n  b: 1\n');
});

const text = 'a text that is long enough to be a slice';
test.each<[string, string, (source: string) => unknown]>([
  ['plain', `k: ${text}`, (source) => YAML.parse(source).k],
  ['single-quoted', `k: '${text}'`, (source) => YAML.parse(source).k],
  ['double-quoted', `k: "${text}"`, (source) => YAML.parse(source).k],
  ['multiline', `k: ${text}\n  ${text}`, (source) => YAML.parse(source).k],
  ['long folded', `k: "${text}${`\\\n${' '.repeat(80)}x`.repeat(5000)}"`, (source) => YAML.parse(source).k],
  ['block', `k: |-\n  ${text}`, (source) => YAML.parse(source).k],
  ['key', `${text}: 1`, (source) => Object.keys(YAML.parse(source))[0]],
  ['comment', `# ${text}\n\nk: 1`, (source) => YAML.parseDocument(source).commentBefore],
  ['error', `k: "\\q ${text}"`, (source) => YAML.parseDocument(source).errors[0]],
])('a kept %s does not keep the source in memory', (_, start, getPart) => {
  const getKeptPart = (i: number): unknown => getPart(`${start}\nfiller: ${`${i} `.repeat(500_000)}\n`);
  getKeptPart(0);
  const before = measureHeap();
  const parts = Array.from({ length: 10 }, (_, i) => getKeptPart(i));
  // The sources take 10 MB or more
  expect(measureHeap() - before).toBeLessThan(2_000_000);
  expect(parts).toHaveLength(10);
});

function measureHeap(): number {
  setFlagsFromString('--expose-gc');
  const collectGarbage = runInNewContext('gc') as () => void;
  collectGarbage();
  collectGarbage();
  return process.memoryUsage().heapUsed;
}

test.each(['a: b\n? c\n', 'a: b\n?\n', 'a: b\n# x\n?\n', 'a: b\n? c\nd: e\n'])(
  'keys without a value are written with the failsafe schema in %j',
  (source) => {
    const doc = YAML.parseDocument(source, { schema: 'failsafe' });
    const newDoc = YAML.parseDocument(doc.toString(), { schema: 'failsafe' });
    expect(newDoc.errors).toEqual([]);
    expect(newDoc.toJS()).toEqual(doc.toJS());
    expect(newDoc.toString()).toBe(doc.toString());
  }
);

test('an empty string in a flow collection keeps its value with the failsafe schema', () => {
  const options = { schema: 'failsafe' } as const;
  const empty = new YAML.Scalar('');
  const doc = new YAML.Document([empty, new Object('')], options);
  doc.add(doc.createAlias(empty));
  // oxlint-disable-next-line unicorn/no-null -- Only null disables directives, for which aliases are resolved.
  doc.setSchema(null, { schema: new YAML.Schema(options) });
  expect(YAML.parse(doc.toString({ collectionStyle: 'flow' }), options)).toEqual(['', '', '']);
});

test('an empty key after a key without a value stays in its item of an ordered map', () => {
  const source = '!!omap\n- ? [ a ]\n- : b\n';
  expect(YAML.parseDocument(source, { version: '1.1' }).toString()).toBe(source);
});

test('control characters after a document end marker line are reported for the next document', () => {
  const docs = YAML.parseAllDocuments('---\na\n... # \u0001\n# \u0002\n---\nb\n');
  expect(docs.map((doc) => doc.errors.length)).toEqual([1, 1]);
});

test.each([
  ['a map', 'a:\n  b:\n    c:\n   # d\n  # e\n  f: 1\n', '{"a":{"b":{"c":null},"f":1}}'],
  ['a sequence', 'a:\n  -\n  # b\n# c\n  - d\n', '{"a":[null,"d"]}'],
])('comments with decreasing indents after an empty node keep %s intact', (_name, source, json) => {
  const doc = YAML.parseDocument(source);
  expect(doc.errors).toEqual([]);
  expect(JSON.stringify(doc)).toBe(json);
  expect((doc.get('a') as YAML.YAMLMap).range?.[2]).toBe(source.length);
});

test('error messages quote only a part of a long token', () => {
  const handle = `!${'x'.repeat(100_000)}!`;
  const doc = YAML.parseDocument(`%TAG ${handle} !a\n%TAG ${handle} !b\n---\n- ${handle}\n`);
  expect(doc.errors.map((error) => error.code)).toContain('BAD_DIRECTIVE');
  for (const { message } of [...doc.errors, ...doc.warnings]) expect(message.length).toBeLessThan(1500);
});

test.each([
  ['!!float 61e9540', '1.1'],
  ['!!int x1', '1.2'],
  ['!!null a', '1.2'],
  ['!!bool a', '1.2'],
  ['!!timestamp a', '1.1'],
  ['!!merge a', '1.1'],
] as const)('the value of %s, which its tag can not resolve, is kept', (source, version) => {
  const options = { logLevel: 'silent', version } as const;
  const doc = YAML.parseDocument(source, options);
  expect(YAML.parse(doc.toString(), options)).toBe(source.split(' ')[1]);
});

test('a custom tag that replaces a built-in one stringifies the strings that it returns', () => {
  const binary: YAML.ScalarTag = {
    tag: 'tag:yaml.org,2002:binary',
    default: true,
    test: /^base64:/,
    resolve: (source) => atob(source.slice('base64:'.length)),
    stringify: ({ value }) => `base64:${btoa(value as string)}`,
  };
  const doc = YAML.parseDocument('!!binary base64:SGVsbG8=\n', { customTags: [binary] });
  expect(doc.toJS()).toBe('Hello');
  expect(doc.toString()).toBe('!!binary base64:SGVsbG8=\n');
});

test.each(['!locked\n# name\n- demo\n', '# name\n!locked\n- demo\n'])(
  'a custom tag may freeze the items of %j',
  (source) => {
    const tag: YAML.CollectionTag = {
      tag: '!locked',
      collection: 'seq',
      resolve: (seq) => {
        for (const item of seq.items) Object.freeze(item);
        return seq;
      },
    };
    const doc = YAML.parseDocument(source, { customTags: [tag] });
    expect(doc.toJS()).toEqual(['demo']);
    expect(doc.toString()).toContain('# name\n');
  }
);

test('a renamed built-in tag uses its own stringifier', () => {
  const schema = new YAML.Schema({ schema: 'core' });
  const tag = schema.tags.find((t) => t.tag === 'tag:yaml.org,2002:bool') as YAML.ScalarTag;
  tag.tag = '!custom';
  try {
    const doc = new YAML.Document(Object.assign(new YAML.Scalar('no'), { tag: '!custom' }), {
      schema,
    });
    expect(doc.toString()).toBe('!custom true\n');
  } finally {
    tag.tag = 'tag:yaml.org,2002:bool';
  }
});

test.each(['-', '- a', 'a:', 'a: 1', 'x', '|\n  x', '[ a ]'])(
  'the comments before and after the end marker of %j stay in its document',
  (contents) => {
    const source = `${contents}\n# first\n# second\n... # end\n---\nx\n`;
    const docs = YAML.parseAllDocuments(source);
    expect(docs[0]?.comment).toBe(' first\n second\n end');
    const output = docs.join('');
    const newDocs = YAML.parseAllDocuments(output);
    expect(newDocs.map((doc) => [doc.comment, doc.commentBefore])).toEqual(
      docs.map((doc) => [doc.comment, doc.commentBefore])
    );
    expect(newDocs.join('')).toBe(output);
  }
);

test.each(['|+\n  x\n\n...\n', 'a: |+\n  x\n\n...\n', '- |+\n  x\n\n...\n'])(
  'a comment that starts with an empty line does not change the block scalar in %j',
  (source) => {
    const doc = YAML.parseDocument(source);
    for (const comment of ['\n', '\n\n', '\n first\n second']) {
      doc.comment = comment;
      expect(YAML.parse(doc.toString())).toEqual(doc.toJS());
    }
    for (const blank of ['  ', '\r\n  ', '\n\t']) {
      expect(YAML.parse(doc.toString({ commentString: () => blank }))).toEqual(doc.toJS());
    }
    for (const start of ['\n', '\r\n', ' \n', '  \r\n\t\n']) {
      const text = doc.toString({
        commentString: (comment) => start + comment.replaceAll(/^/gm, '#'),
      });
      expect(YAML.parse(text)).toEqual(doc.toJS());
    }
  }
);

test.each([
  '? a:\n',
  'x:\n  ? - a\n',
  '- ? a: 1\n',
  '?\n',
  '? &a\u{A0}b\n  - c\n',
  '? &a\u{2028}b\n',
  '? &a\u{A0}b |+\n  t\n\n',
  '? &a\n',
  '? |+\n  t\n\n',
  '? - ? a: 1\n',
])('a document comment stays out of the last key of %j', (source) => {
  for (const end of ['', '...\n']) {
    const doc = YAML.parseDocument(source + end, { logLevel: 'silent' });
    doc.comment = ' first\n second';
    const newDoc = YAML.parseDocument(doc.toString(), { logLevel: 'silent' });
    expect(newDoc.toJS()).toEqual(doc.toJS());
    expect(newDoc.comment).toBe(doc.comment);
    expect(newDoc.toString()).toBe(doc.toString());
  }
});

test.each(['? a:\n', '? -\n', 'x:\n  ? - a\n', '- ? a: 1\n'])(
  'a comment that a formatter expands stays out of the last key of %j',
  (source) => {
    const doc = YAML.parseDocument(`${source}... # first\n`, { logLevel: 'silent' });
    const text = doc.toString({ commentString: (comment) => `#${comment}\n# extra` });
    const newDoc = YAML.parseDocument(text, { logLevel: 'silent' });
    expect(newDoc.toJS()).toEqual(doc.toJS());
    expect(newDoc.comment).toBe(' first\n extra');
  }
);

test.each([
  '? |\n  t\n',
  '? >-\n  t\n',
  'a:\n  ? |-\n    t\n',
  '? b\n',
  '? "a\\nb"\n',
  "? 'a\n\n  b'\n",
  '? !!str "a\\nb"\n',
  '? a\n\n  b\n',
])('the comments after %j stay in their document', (source) => {
  for (const end of ['', '...\n']) {
    const text = `${source}\n# first\n# last\n${end}---\nx\n`;
    const docs = YAML.parseAllDocuments(text, { logLevel: 'silent' });
    const newDocs = YAML.parseAllDocuments(docs.join(''), { logLevel: 'silent' });
    expect(newDocs[0]?.comment).toBe(' first\n last');
    expect(newDocs.join('')).toBe(docs.join(''));
  }
});

test.each([
  '|+\n\n',
  '>+\n\n\n',
  '- |+\n\n',
  '? |+\n\n',
  '|+\n  \t\n',
  '|\n',
  '>\n',
  '|+\n',
  '- |\n',
  '? >-\n',
  '? |\n  t\n',
  '? >\n  t\n',
  '? |-\n  t\n',
  'a:\n  ? |\n    t\n',
  'a: |\n  t\n',
  'a: >-\n  t\n',
  '- |+\n  t\n\n',
  '|\n  t\n',
])('a comment that a formatter indents changes neither %j nor its document', (source) => {
  for (const end of ['', '...\n']) {
    const doc = YAML.parseDocument(source + end, { logLevel: 'silent' });
    doc.comment = ' first\n last';
    for (const start of ['', '      \n', '\t\r\n    \n']) {
      const text = doc.toString({
        commentString: (comment) => start + comment.replaceAll(/^/gm, '    #').replace('\n', '\n      \n'),
      });
      const newDoc = YAML.parseDocument(text, { logLevel: 'silent' });
      expect(newDoc.toJS()).toEqual(doc.toJS());
      expect(newDoc.comment).toBe(' first\n\n last');
    }
  }
});

test.each(['? []\n', '? {}\n'])('a comment after %j stays in its document in block style', (source) => {
  const docs = YAML.parseAllDocuments(`${source}# first\n# last\n---\nx\n`, {
    logLevel: 'silent',
  });
  const text = docs.map((doc) => doc.toString({ collectionStyle: 'block' })).join('');
  const newDocs = YAML.parseAllDocuments(text, { logLevel: 'silent' });
  expect(newDocs.map((doc) => doc.comment)).toEqual(docs.map((doc) => doc.comment));
});

test.each([
  ['? - "a"\n', { schema: 'failsafe' }, {}],
  ['? - "a"\n', { schema: 'json' }, {}],
  ['? &a\n', { schema: 'failsafe' }, {}],
  ['{ ? { a: } }\n', {}, { collectionStyle: 'block' }],
  ['? { a: }\n', {}, { collectionStyle: 'block' }],
  ['? a:\n', {}, { collectionStyle: 'flow' }],
] as const)('a document comment changes neither key nor value of %j with %j and %j', (source, schema, style) => {
  const options = { ...schema, logLevel: 'silent' } as const;
  for (const end of ['', '...\n']) {
    const doc = YAML.parseDocument(source + end, options);
    doc.comment = ' first\n second';
    const text = doc.toString(style);
    const docWithDefaults = YAML.parseDocument(source + end, {
      ...options,
      toStringDefaults: style,
    });
    docWithDefaults.comment = doc.comment;
    expect(docWithDefaults.toString()).toBe(text);
    const newDoc = YAML.parseDocument(text, options);
    expect(newDoc.errors).toEqual([]);
    expect(newDoc.toJS()).toEqual(doc.toJS());
    expect(newDoc.comment).toBe(doc.comment);
  }
});

test.each(['x\n', '"x"\n', '|\n  x\n', '|+\n  x\n\n', '[ a ]\n', 'a: 1\n', '- a\n'])(
  'an empty line between the comments after %j stays',
  (source) => {
    for (const end of ['', '...\n', '...\n---\nx\n']) {
      const text = YAML.parseAllDocuments(`${source}# first\n\n# last\n${end}`).join('');
      expect(YAML.parseAllDocuments(text)[0]?.comment).toBe(' first\n\n last');
      expect(YAML.parseAllDocuments(text).join('')).toBe(text);
    }
  }
);

test('a document comment stays out of the last key of a value that is not a node yet', () => {
  const options = { logLevel: 'silent', version: '1.1' } as const;
  const map = YAML.parseDocument('? - a\n').contents;
  const write = (value: unknown): string => {
    const doc = YAML.parseDocument('config: []\n...\n', options);
    doc.set('config', value);
    doc.comment = ' first\n last';
    return doc.toString();
  };
  for (const value of [[map], new Set([['a']]), { b: [map] }]) {
    expect(write(value)).toMatch(/\n *:\n\n# first\n# last\n\.{3}\n$/);
  }
  for (const value of [[map, 'c'], { b: map, c: [] }, { b: map, c: undefined, d: 1 }]) {
    expect(write(value)).toMatch(/\n# first\n# last\n\.{3}\n$/);
  }
});

test.each(['', '...\n'])('comments are formatted once and in order before %j', (end) => {
  const doc = YAML.parseDocument(`# heading\n\na: 1 # value\n${end}`);
  doc.comment = ' footer';
  let count = 0;
  const text = doc.toString({ commentString: (comment) => `#${comment} ${++count}` });
  expect(text.match(/#.*/g)).toEqual(['# heading 1', '# value 2', '# footer 3']);
});

test.each(['|+', '>+', '|', '>-'])('a document comment stays out of a key that a tag writes as %s', (header) => {
  const starts = ['', '# header\n', ' # header\n', '\t# header\n', '\n', ' \n\n'];
  const anchors = ['&key ', '&key\t', '&key\n', '&key # header\n', '# header\n&key ', '\n&k\u{A0}y '];
  for (const start of [...starts, ...anchors]) {
    const tag: YAML.ScalarTag = {
      tag: '!custom',
      resolve: (value) => value,
      stringify: (_item, ctx, _onComment, onChompKeep) => {
        if (header.endsWith('+')) onChompKeep?.();
        return `${start.replaceAll('\n', `\n${ctx.indent}`)}${header}\n${ctx.indent}  x\n`;
      },
    };
    const options: YAML.SchemaOptions & YAML.DocumentOptions = { customTags: [tag], logLevel: 'silent' };
    const lastLine = header.endsWith('+') ? '\n' : '';
    const doc = YAML.parseDocument(`? !custom ${header}\n  x\n${lastLine}...\n`, options);
    doc.comment = ' first\n last';
    const newDoc = YAML.parseDocument(doc.toString(), options);
    expect(newDoc.comment).toBe(doc.comment);
    expect(Object.keys(newDoc.toJS() as object)).toEqual(Object.keys(doc.toJS() as object));
  }
});

test.each(['', '# note', ' # note', ' ', '\t', '&key', ' &key # note'])(
  'a document comment stays out of a key that a tag writes as %j',
  (key) => {
    const tag: YAML.ScalarTag = { tag: '!custom', resolve: (value) => value, stringify: () => key };
    const options: YAML.SchemaOptions & YAML.DocumentOptions = { customTags: [tag], logLevel: 'silent' };
    const doc = YAML.parseDocument('? !custom\n...\n', options);
    doc.comment = ' first\n last';
    expect(YAML.parseDocument(doc.toString(), options).comment).toBe(doc.comment);
  }
);

test.each(['---\n...\n', '--- &x\n...\n', '--- !!str\n...\n'])('several comment lines after %j stay', (start) => {
  const doc = YAML.parseDocument(`${start}# first\n# second\n`);
  expect(doc.comment).toBe(' first\n second');
  const newDoc = YAML.parseDocument(doc.toString());
  expect(newDoc.comment).toBe(doc.comment);
  expect(newDoc.toJS()).toEqual(doc.toJS());
});

test.each(['a: x', '- x', '[ x ]', '? x', '"x"'])(
  'a document comment stays out of a key that a tag writes as %s',
  (key) => {
    const tag: YAML.ScalarTag = {
      tag: '!a',
      resolve: (value) => value,
      stringify: (_, ctx) => `\n${ctx.indent}${key}`,
    };
    const options: YAML.SchemaOptions & YAML.DocumentOptions = { customTags: [tag], logLevel: 'silent' };
    const doc = YAML.parseDocument('? !a x\n...\n', options);
    doc.comment = ' first\n last';
    expect(YAML.parseDocument(doc.toString(), options).comment).toBe(doc.comment);
  }
);

test.each([1, 2, 3, 4, 9, 12])(
  'a raw object that becomes a string is a readable key with an indent of %d',
  (indent) => {
    const text = ' padded\ntext';
    // oxlint-disable-next-line unicorn/new-for-builtins -- boxed strings are the tested input
    for (const key of [new String(text), { toJSON: () => text }]) {
      for (const value of [1, undefined]) {
        const doc = new YAML.Document({});
        doc.add(new YAML.Pair(key, value));
        const newDoc = YAML.parseDocument(doc.toString({ indent }));
        expect(newDoc.errors).toEqual([]);
        expect(Object.keys(newDoc.toJS() as object)).toEqual([text]);
      }
    }
  }
);

test.each([1, 2, 3, 4, 9, 12])('a padded string after a collection key is readable with an indent of %d', (indent) => {
  const doc = new YAML.Document(new Map([[['a'], ' padded\ntext']]));
  const newDoc = YAML.parseDocument(doc.toString({ indent }));
  expect(newDoc.errors).toEqual([]);
  expect(newDoc.toJS({ mapAsMap: true })).toEqual(new Map([[['a'], ' padded\ntext']]));
});

test('a document comment stays out of an open key that a tag writes', () => {
  const texts = [
    '? - a',
    '? a: 1',
    '?',
    '? &a',
    '- ? - a',
    'a: 1\n? - a',
    '? |\n  a',
    '? |+\n  a\n',
    'a:\n  ? - a',
    '- a',
    'a:',
    '? a',
  ];
  for (const text of texts) {
    for (const start of ['!a x\n', '- !a x\n', 'k: !a x\n', 'k:\n  - !a x\n']) {
      const tag: YAML.ScalarTag = {
        tag: '!a',
        resolve: (value) => value,
        stringify: (_, { indent }) => `\n${indent}${text.replaceAll('\n', `\n${indent}`)}`,
      };
      const options = { customTags: [tag], logLevel: 'silent' } as YAML.ParseOptions & YAML.SchemaOptions;
      const doc = YAML.parseDocument(`${start}...\n`, options);
      doc.comment = ' first\n last';
      const newDoc = YAML.parseDocument(doc.toString(), options);
      expect([text, start, newDoc.comment]).toEqual([text, start, doc.comment]);
    }
  }
});

test.each(['? - a', '- ? - a', 'a: 1\n? a: 1', 'a: 1', '|-\na', '>-\na', '# x', ''])(
  'a document comment stays out of a collection that writes itself as %j',
  (text) => {
    class CustomMap extends YAML.YAMLMap {
      override toString(): string {
        return text;
      }
    }
    const customTags: YAML.CollectionTag[] = [{ tag: '!a', collection: 'map', nodeClass: CustomMap }];
    for (const end of ['', '...\n']) {
      const doc = YAML.parseDocument(`!a\nb: 1\n${end}`, { customTags });
      doc.comment = ' first\n last';
      expect(YAML.parseDocument(doc.toString(), { logLevel: 'silent' }).comment).toBe(doc.comment);
    }
  }
);

test.each(['', '...\n'])('a document comment stays out of replaced contents before %j', (end) => {
  for (const value of ['a\nb\n', '\n', '', 'a', undefined, false, 0, ['a'], { a: 'b\n\n' }]) {
    const doc = YAML.parseDocument(`old\n${end}`);
    doc.setIn([], value);
    doc.comment = ' first\n last';
    for (const defaultStringType of ['PLAIN', 'BLOCK_LITERAL'] as const) {
      const text = doc.toString({ defaultStringType });
      const newDoc = YAML.parseDocument(text);
      expect(newDoc.toJS() ?? undefined).toEqual(value);
      expect(newDoc.comment).toBe(' first\n last');
      if (end) expect(YAML.parseAllDocuments(`${text}---\nnext\n`)[1]?.commentBefore).toBeFalsy();
    }
  }
});

test.each(['', '...\n'])('replaced contents are written by the tag that converts them before %j', (end) => {
  class Token {
    name: string;
    constructor(name: string) {
      this.name = name;
    }
  }
  const customTags: YAML.ScalarTag[] = [
    {
      tag: '!token',
      default: true,
      identify: (value) => value instanceof Token,
      test: /^TOKEN_[A-Z]+$/,
      resolve: (text) => new Token(text.slice('TOKEN_'.length)),
      createNode: (_, value) => new YAML.Scalar((value as Token).name),
      stringify: ({ value }) => `TOKEN_${String(value)}`,
    },
  ];
  const doc = YAML.parseDocument(`old\n${end}`, { customTags });
  doc.setIn([], new Token('YES'));
  expect(doc.toString()).toBe(`TOKEN_YES\n${end}`);
  doc.comment = ' first\n last';
  const newDoc = YAML.parseDocument(doc.toString(), { customTags });
  expect(newDoc.toJS()).toEqual(new Token('YES'));
  expect(newDoc.comment).toBe(doc.comment);
});

test.each(['', '# node'])('a document comment stays out of a replaced empty string that a tag writes as %j', (text) => {
  for (const end of ['', '...\n']) {
    const doc = YAML.parseDocument(`old\n${end}`, {
      customTags: (tags) => [
        ...tags.filter((tag) => typeof tag === 'string' || tag.tag !== 'tag:yaml.org,2002:str'),
        { tag: '!empty', identify: (value) => value === '', resolve: String, stringify: () => text },
      ],
    });
    doc.setIn([], '');
    doc.comment = ' first\n last';
    expect(YAML.parseDocument(doc.toString(), { logLevel: 'silent' }).comment).toBe(doc.comment);
  }
});

test.each(['', '...\n'])(
  'replaced contents keep the comments and spacing of the node that a tag creates before %j',
  (end) => {
    class Token {}
    const customTags: YAML.ScalarTag[] = [
      {
        tag: '!token',
        identify: (value) => value instanceof Token,
        resolve: String,
        createNode: () =>
          Object.assign(new YAML.Scalar('value'), { commentBefore: ' heading', comment: ' inline', spaceBefore: true }),
      },
    ];
    const doc = YAML.parseDocument(`---\nold\n${end}`, { customTags });
    doc.setIn([], new Token());
    doc.comment = ' first\n last';
    const text = doc.toString();
    expect(text).toMatch(/^---\n\n# heading\n!token value # inline\n/);
    expect(YAML.parseDocument(text, { customTags }).comment).toBe(doc.comment);
  }
);

test.each(['', '...\n'])('a document comment stays out of a replaced NaN that a tag writes before %j', (end) => {
  const doc = YAML.parseDocument(`old\n${end}`, {
    customTags: (tags) => [
      { tag: '!nan', identify: Number.isNaN, resolve: () => Number.NaN, stringify: () => '|-\na' },
      ...tags,
    ],
  });
  doc.setIn([], Number.NaN);
  doc.comment = ' first\n last';
  const newDoc = YAML.parseDocument(doc.toString(), { logLevel: 'silent' });
  expect([newDoc.toJS(), newDoc.comment]).toEqual(['a', doc.comment]);
});

test.each(['str', 'bool'])('a custom !!%s tag writes the collection that it creates', (name) => {
  class Name {
    name: string;
    constructor(name: string) {
      this.name = name;
    }
  }
  const tag = `tag:yaml.org,2002:${name}`;
  const customTag: YAML.ScalarTag = {
    tag,
    identify: (value) => value instanceof Name,
    createNode: (schema, value) => {
      const map = new YAML.YAMLMap(schema);
      map.set('name', (value as Name).name);
      return map;
    },
    resolve: (text) => ({ name: text }),
    stringify: (node) => String((node as unknown as YAML.YAMLMap).get('name')),
  };
  const doc = new YAML.Document(new Name('alice'), {
    customTags: (tags) => [...tags.filter((t) => typeof t === 'string' || t.tag !== tag), customTag],
  });
  expect(doc.toString()).toBe(`!!${name}\nalice\n`);
});

test.each(['?', '? &key'])(
  'a document comment needs no marker after a flow collection that ends with a custom %j',
  (text) => {
    class Token {}
    const customTags: YAML.ScalarTag[] = [
      { tag: '!a', default: true, identify: (value) => value instanceof Token, resolve: String, stringify: () => text },
    ];
    for (const value of [[new Token()], { a: [new Token()] }]) {
      const doc = new YAML.Document(value, { customTags });
      doc.comment = ' first\n last';
      const output = doc.toString({ collectionStyle: 'flow', directives: false });
      expect(output).toMatch(/ \?.* [\]}]\n\n# first\n# last\n$/);
      const newDoc = YAML.parseDocument(output);
      expect(newDoc.errors).toEqual([]);
      expect(newDoc.comment).toBe(doc.comment);
    }
  }
);

test('a document comment stays out of a root block scalar that a tag writes', () => {
  const texts = [
    '| # x\na',
    '|\n \n',
    '|+\n \n',
    '>-\n  \n\n',
    '\uFEFF|\na',
    '\uFEFF|\n \n',
    '|\n \n a',
    '| # x y\na',
    '>-\na',
    '|+\na\n\n',
    '|\n\na',
    '|+\n\n',
    '# x\n|\na',
    '|\n a',
    '|2\n  a',
    '>+1\n\n a\n',
  ];
  for (const text of texts) {
    for (const tagName of ['!a', 'tag:yaml.org,2002:str']) {
      for (const end of ['', '...\n']) {
        const tag: YAML.ScalarTag = { default: true, tag: tagName, resolve: (value) => value, stringify: () => text };
        const options: YAML.SchemaOptions = { customTags: [tag] };
        const doc = YAML.parseDocument(`!<${tagName}> a\n${end}`, options);
        const value: unknown = YAML.parse(doc.toString(), options);
        doc.comment = ' first\n last';
        const newDoc = YAML.parseDocument(doc.toString(), options);
        expect(newDoc.comment).toBe(doc.comment);
        expect(newDoc.toJS()).toBe(value);
      }
    }
  }
});

test.each(['a: 1\n', '? - a\n', '| # x\n  a\n'])(
  'a comment added while %j is written is written the next time',
  (body) => {
    const doc = YAML.parseDocument(`# heading\n\n${body}...\n`);
    const commentString = (comment: string): string => {
      doc.comment = ' first\n last';
      return comment.replaceAll(/^/gm, '#');
    };
    expect(doc.toString({ commentString })).toBe(`# heading\n\n${body.replace('  a', 'a')}...\n`);
    expect(YAML.parseDocument(doc.toString()).comment).toBe(' first\n last');
  }
);

test('a formatter may remove the comment that it formats', () => {
  const doc = YAML.parseDocument('a: 1\n... # x\n');
  const text = doc.toString({
    commentString: (comment) => {
      doc.comment = '';
      return `#${comment}\n# y`;
    },
  });
  expect(text).toBe('a: 1\n\n# x\n# y\n...\n');
});

test.each(['- a\n\n# first\n\n# second\n...\n', 'a:\n\n# first\n# last\n...\n'])(
  'the empty lines around comments before an end marker stay in %j',
  (source) => {
    expect(YAML.parseDocument(source).toString()).toBe(source);
  }
);

test.each([
  ['a:\n\n... # first\n# last\n', 'a:\n\n# first\n# last\n...\n'],
  ['? !!str # x\n\n\n\n... # first\n# last\n', '? !!str ""\n  # x\n\n# first\n# last\n...\n'],
])('comments after the end marker of %j move before it once', (source, expected) => {
  expect(YAML.parseDocument(source).toString()).toBe(expected);
  expect(YAML.parseDocument(expected).toString()).toBe(expected);
});

test('a comment before an end marker is formatted once', () => {
  const doc = YAML.parseDocument('a: 1\n... # first\n');
  const comments: string[] = [];
  const text = doc.toString({
    commentString: (comment) => {
      comments.push(comment);
      return `# ${comments.length}\n# extra`;
    },
  });
  expect(comments).toEqual([' first']);
  expect(text).toBe('a: 1\n\n# 1\n# extra\n...\n');
});

test.each(['a: |+\n  x\n  # y\n\n\n', '|+\n  x # y\n\n\n', '- |+ # c\n  # y\n\n\n'])(
  'a document comment does not shorten the block scalar in %j',
  (source) => {
    for (const end of ['', '...\n']) {
      const doc = YAML.parseDocument(source + end);
      doc.comment = ' first\n last';
      const newDoc = YAML.parseDocument(doc.toString());
      expect([newDoc.toJS(), newDoc.comment]).toEqual([doc.toJS(), doc.comment]);
    }
  }
);

test.each([
  [/^(?:~|null)?$/, '[ null ]\n'],
  [/^~?$/, '[ ~ ]\n'],
  [/^$/, '[ !!null ]\n'],
])('an empty item of a flow sequence reads back as null if only %s is null', (nullText, expected) => {
  const { tags } = new YAML.Schema({ schema: 'core' });
  const nullTag = tags.find((tag) => tag.tag === 'tag:yaml.org,2002:null') as YAML.ScalarTag;
  const resolve: YAML.ScalarTag['resolve'] = (value, onError, options) =>
    nullText.test(value) ? nullTag.resolve(value, onError, options) : value;
  const report: YAML.ScalarTag['resolve'] = (value, onError, options) => {
    if (!nullText.test(value)) onError('Not null');
    return nullTag.resolve(value, onError, options);
  };
  const nonEmptyTag: YAML.ScalarTag = {
    tag: '!nonempty',
    resolve: (value) => {
      if (!value) throw new Error('Empty');
      return value;
    },
  };
  for (const tag of [
    { ...nullTag, test: nullText },
    { ...nullTag, resolve },
    { ...nullTag, resolve: report },
  ]) {
    const customTags = (): YAML.Tags => [nonEmptyTag, ...tags.map((other) => (other === nullTag ? tag : other))];
    const doc = YAML.parseDocument('-\n', { customTags });
    const text = doc.toString({ collectionStyle: 'flow', nullStr: '' });
    expect(text).toBe(expected);
    expect(YAML.parse(text, { customTags })).toEqual(doc.toJS());
  }
});

test.each(['', ' ', '\t'])(
  'empty lines after the comment of an item that a tag writes as %j settle at once',
  (text) => {
    const customTags: YAML.ScalarTag[] = [{ tag: '!a', resolve: String, stringify: () => text }];
    const doc = YAML.parseDocument('- !a # inline\n\n\n... # first\n# last\n', { customTags });
    const newDoc = YAML.parseDocument(doc.toString(), { customTags });
    expect(newDoc.comment).toBe(doc.comment);
    expect(newDoc.toString()).toBe(doc.toString());
  }
);

test.each(['? - a\n', '? a: 1\n', 'b:\n  ? - a\n', '? |+\n  a\n\n', '&a\n', 'a: &a\n'])(
  'a document comment adds no marker to %j without directives',
  (source) => {
    const doc = YAML.parseDocument(source);
    doc.comment = ' first\n last';
    const text = doc.toString({ directives: false });
    expect(text).toMatch(/\n# first\n# last\n$/);
    expect(text).not.toContain('...');
    expect(YAML.parse(text, { logLevel: 'silent' })).toEqual(doc.toJS());
  }
);

test.each(['- a:\n  # x\n', 'a:\n  b: 1\n  # x\n', 'a:\n  - 1\n  # x\n', '- a: |\n    b\n  # x\n', '- ? a\n  # x\n'])(
  'a document comment stays out of the last node of %j, which ends with a comment',
  (source) => {
    const doc = YAML.parseDocument(source + '... # first\n# last\n');
    const newDoc = YAML.parseDocument(doc.toString());
    expect(newDoc.comment).toBe(' first\n last');
    expect(newDoc.toJS()).toEqual(doc.toJS());
    expect(newDoc.toString()).toBe(doc.toString());
  }
);

test.each(['- |+\n  x # y\n\n\n', 'a: |+\n  x # y\n\n\n', '- - >+\n    x # y\n\n'])(
  'a document comment does not shorten %j whatever a formatter makes of the comment of its contents',
  (source) => {
    for (const inner of ['', ' ', '\n', '\n  ', '\n\n', '\r', ' \r', '\r\n', '    \t', '  # inner', '    # inner']) {
      const commentString = (comment: string): string =>
        comment === ' inner' ? inner : comment.replaceAll(/^/gm, '#');
      for (const end of ['', '...\n']) {
        const doc = YAML.parseDocument(source + end);
        (doc.contents as YAML.Node).comment = ' inner';
        const value: unknown = YAML.parse(doc.toString({ commentString }));
        doc.comment = ' first\n last';
        const newDoc = YAML.parseDocument(doc.toString({ commentString }));
        expect(newDoc.errors).toEqual([]);
        expect(newDoc.toJS()).toEqual(value);
        expect(newDoc.comment).toBe(doc.comment);
      }
    }
  }
);

const indentInnerComment = (comment: string): string => (comment === ' inner' ? '    # inner' : `#${comment}`);

test.each(['a:\n  b: |+\n    x\n\n', 'a:\n  - |+\n    x\n\n', 'a:\n  - - >+\n      x\n'])(
  'a document comment does not change %j if a formatter writes a comment into its scalar',
  (source) => {
    for (const end of ['', '...\n']) {
      const doc = YAML.parseDocument(source + end);
      const node = doc.get('a') as YAML.YAMLMap | YAML.YAMLSeq;
      node.commentBefore = ' before';
      node.comment = ' inner';
      const value: unknown = YAML.parse(doc.toString({ commentString: indentInnerComment }));
      expect(JSON.stringify(value)).toContain('# inner');
      doc.comment = ' last';
      expect(YAML.parse(doc.toString({ commentString: indentInnerComment }))).toEqual(value);
    }
  }
);

test.each(['\n', '\r', '\r\n'])(
  'comments of an item with the line break %j stay apart from a document comment',
  (eol) => {
    for (const source of ['a:\n  - b\n...\n', 'a:\n  - b\n', 'k:\n  a:\n    - b\n...\n']) {
      const doc = YAML.parseDocument(source);
      const path = source.startsWith('k') ? ['k', 'a', 0] : ['a', 0];
      (doc.getIn(path, true) as YAML.Scalar).comment = ' item';
      doc.comment = ' first\n last';
      const written = YAML.parseDocument(
        doc.toString({
          commentString: (comment) => (comment === ' item' ? `# c${eol}  # d` : comment.replaceAll(/^/gm, '#')),
        })
      );
      expect(written.errors).toEqual([]);
      expect(written.toJS()).toEqual(doc.toJS());
      expect(written.comment).toBe(' first\n last');
    }
  }
);

test.each(['\n', '\r', '\r\n'])('a header comment that a formatter breaks with %j stays out of the scalar', (eol) => {
  const commentString = (comment: string): string => `#${comment}${eol}  # wrapped`;
  for (const source of [
    'a: >+ # note\n  hello\n\n',
    '| # note\n  hello\n',
    '- |2- # note\n    hello\n',
    '- | # note\n',
  ]) {
    const doc = YAML.parseDocument(source);
    const written = YAML.parseDocument(doc.toString({ commentString }));
    expect(written.errors).toEqual([]);
    expect(written.toJS()).toEqual(doc.toJS());
    expect(written.toString()).toContain('# note');
    expect(written.toString()).toContain('# wrapped');
  }
});

test.each(['map', 'seq', '!own'])('a tag without a writer writes the collection that it creates as %s', (name) => {
  const tag = name.startsWith('!') ? name : `tag:yaml.org,2002:${name}`;
  class Person {}
  const doc = new YAML.Document(new Person(), {
    customTags: (tags) => [
      ...tags.filter((other) => typeof other === 'string' || other.tag !== tag),
      {
        tag,
        identify: (value) => value instanceof Person,
        resolve: String,
        createNode: (schema) => {
          const node = name === 'seq' ? new YAML.YAMLSeq(schema) : new YAML.YAMLMap(schema);
          node.items.push((name === 'seq' ? new YAML.Scalar('alice') : new YAML.Pair('name', 'alice')) as never);
          return node;
        },
      },
    ],
  });
  expect(YAML.parse(doc.toString(), { logLevel: 'silent' })).toEqual(doc.toJS());
});

test.each(['? - a\n', 'x:\n  ? - a\n', '- |+\n  a\n\n', 'a:\n'])(
  'a formatter that removes the comment of %j adds no marker',
  (source) => {
    const doc = YAML.parseDocument(source);
    const value: unknown = doc.toJS();
    for (const comment of [' removed', ' first\n last']) {
      doc.comment = comment;
      for (const formatted of ['', ' ', '\n']) {
        const written = doc.toString({ commentString: () => formatted });
        expect(written).not.toContain('...');
        expect(YAML.parse(written)).toEqual(value);
      }
    }
  }
);

test.each(['? [k]: a]', '? |', '- ? >-'])('a document comment after the custom text %j', (text) => {
  class CustomMap extends YAML.YAMLMap {
    override toString(): string {
      return text;
    }
  }
  for (const directives of [undefined, false] as const) {
    // Only an end marker can keep the comment out of the inner mapping
    if (directives === false && text.startsWith('? [')) continue;
    const doc = new YAML.Document();
    doc.contents = new CustomMap(doc.schema);
    doc.comment = ' first\n last';
    const res = YAML.parseDocument(doc.toString({ directives }));
    expect(res.errors).toEqual([]);
    expect(res.comment).toBe(' first\n last');
  }
});

test.each(['? - a', '? a: 1', '- ? |+\n    a\n\n', 'k:\n  ? |+\n    a\n\n', '!!set\n? - a', '? - a\n?', '?'])(
  'the document comment after %j stays in its document of a stream',
  (source) => {
    const docs = YAML.parseAllDocuments(`${source}\n...\n---\nnext\n`);
    assert(Array.isArray(docs) && docs[0]);
    docs[0].comment = ' one\n two';
    const res = YAML.parseAllDocuments(docs.map(String).join(''));
    expect(res.map(({ errors }) => errors)).toEqual([[], []]);
    expect(res.map((doc) => doc.toJS({ mapAsMap: true }))).toEqual(docs.map((doc) => doc.toJS({ mapAsMap: true })));
    expect(res.map((doc) => doc.comment ?? doc.commentBefore ?? 'none')).toEqual([' one\n two', 'none']);
  }
);

test('a document comment does not give a last key without a value another value', () => {
  const blank = { tag: '!blank', default: true, test: /^$/, resolve: () => 'missing' } as const;
  const cases: Parameters<typeof YAML.parseDocument>[1][] = [
    { customTags: (tags) => [blank, ...tags] },
    { customTags: [{ ...blank, tag: 'tag:yaml.org,2002:null', identify: (value: unknown) => value === null }] },
    { schema: 'failsafe' },
    { schema: 'json' },
    { compat: 'failsafe' },
    { compat: 'core', version: '1.1' },
    { compat: [{ ...blank, default: 'key' }, 'null'] },
  ];
  for (const options of cases) {
    const doc = YAML.parseDocument('? - "a"\n', options);
    doc.comment = ' first\n last';
    const res = YAML.parseDocument(doc.toString(), options);
    expect([...res.errors, ...res.warnings]).toEqual([]);
    expect(res.comment).toBe(doc.comment);
    expect(res.toJS({ mapAsMap: true })).toEqual(doc.toJS({ mapAsMap: true }));
  }
});

test('a document comment adds no pair to custom text that ends like an earlier pair', () => {
  class CustomMap extends YAML.YAMLMap {
    override toString(ctx?: { indent: string }): string {
      return `\n${ctx?.indent}? - a`;
    }
  }
  for (const source of ['p:\n  ? - a\nb:\n  n: {}\n', '? - a\nb:\n  n: {}\n']) {
    const doc = YAML.parseDocument(source);
    doc.setIn(['b', 'n'], new CustomMap(doc.schema));
    const value: unknown = YAML.parse(doc.toString(), { mapAsMap: true });
    doc.comment = ' first\n last';
    expect(YAML.parse(doc.toString(), { mapAsMap: true })).toEqual(value);
  }
});

test('a document comment adds no pair to custom text after built-in text', () => {
  class CustomMap extends YAML.YAMLMap {
    override toString(...args: Parameters<YAML.YAMLMap['toString']>): string {
      return `${super.toString(...args)}\nb:\n  ? - a`;
    }
  }
  const doc = new YAML.Document();
  const map = new CustomMap(doc.schema);
  map.items = [new YAML.Pair(doc.createNode(['a']))];
  doc.contents = map;
  const value: unknown = YAML.parse(doc.toString(), { mapAsMap: true });
  doc.comment = ' first\n last';
  expect(YAML.parse(doc.toString(), { mapAsMap: true })).toEqual(value);
});

test('a document comment adds no pair to the text of a custom pair', () => {
  class CustomPair extends YAML.Pair {
    override toString(...args: Parameters<YAML.Pair['toString']>): string {
      return `${super.toString(...args)}\nb:\n  ? - a`;
    }
  }
  const doc = new YAML.Document({});
  assert(YAML.isMap(doc.contents));
  doc.contents.items = [new CustomPair(doc.createNode(['a']))];
  const value: unknown = YAML.parse(doc.toString(), { mapAsMap: true });
  doc.comment = ' first\n last';
  const res = YAML.parseDocument(doc.toString());
  expect(res.toJS({ mapAsMap: true })).toEqual(value);
  expect(res.comment).toBe(doc.comment);
});

test.each([
  '!t\n- a\n',
  '!t\n# x\n- a\n',
  '# x\n!t\n- a\n',
  '!t\n\n# x\n- a\n',
  '!t\n# x\n[a]\n',
  'k: !t\n  # x\n  - a\n',
])('the empty line that a custom tag sets is kept, and its comment is not repeated, in %j', (source) => {
  const tag = {
    tag: '!t',
    collection: 'seq',
    resolve(node: YAML.YAMLMap | YAML.YAMLSeq) {
      node.commentBefore = ' custom';
      node.spaceBefore = true;
      return node;
    },
  } as const;
  const doc = YAML.parseDocument(source, { customTags: [tag] });
  const node = YAML.isMap(doc.contents) ? doc.contents.get('k', true) : doc.contents;
  assert(YAML.isNode(node));
  expect(node.spaceBefore).toBe(true);
  const text = doc.toString();
  expect(YAML.parseDocument(text, { customTags: [tag] }).toString()).toBe(text);
});

test('the properties of an empty key are not those of its mapping', () => {
  const options = { mapAsMap: true };
  expect(YAML.parse('a:\n  !!str : 1\n', options)).toEqual(new Map([['a', new Map([['', 1]])]]));
  for (const source of [
    'a: &m\n  &k : 1\nb: *k\n',
    '? x\n: &m\n  ? &k\n  : 1\n? y\n: *k\n',
    '? |\n  x\n: &k : 1\n? y\n: *k\n',
  ]) {
    const doc = YAML.parseDocument(source);
    expect(doc.errors).toEqual([]);
    expect([...(doc.toJS(options) as Map<string, unknown>).values()][1]).toBeNull();
    expect(YAML.parse(doc.toString(), options)).toEqual(doc.toJS(options));
  }
});

test.each(['k', ':k', '-k', '?k', '- k', ': k', '"k', 'a,"'])(
  'a document comment after a scalar with the key %j',
  (key) => {
    for (const value of ['a\nb\n\n', '- z\nk: 1\n', '', 'x']) {
      for (const contents of [{ [key]: value }, { a: { [key]: value } }, [{ b: 1, [key]: value }]]) {
        const doc = new YAML.Document(contents);
        assert(YAML.isCollection(doc.contents));
        for (const [inner, indent] of [
          [undefined, 1],
          [undefined, 2],
          [' inner', 1],
          [' inner', 2],
        ] as const) {
          doc.contents.comment = inner;
          doc.comment = ' first\n last';
          const text = doc.toString({ indent });
          expect(text).not.toContain('...');
          const res = YAML.parseDocument(text);
          expect(res.toJS()).toEqual(contents);
          // The comment that ends the contents may become a part of it
          expect(res.comment?.endsWith(' first\n last')).toBe(true);
          // White space as the comment of a node would be a part of a scalar that ends the contents
          if (!inner) expect(YAML.parse(doc.toString({ indent, commentString: () => ' ' }))).toEqual(contents);
        }
      }
    }
  }
);

test('the default for directives of a document applies to its markers', () => {
  const options = { toStringDefaults: { directives: false }, logLevel: 'silent' } as const;
  for (const source of ['? - a\n', 'k:\n  ? - a\n', '---\na: 1\n']) {
    const doc = YAML.parseDocument(source, options);
    doc.comment = ' first\n last';
    expect(doc.toString()).toBe(doc.toString({ directives: false }));
    expect(doc.toString()).not.toMatch(/^(?:---|\.\.\.)/m);
    expect(doc.toString({ directives: true })).toMatch(/^---\n/);
  }
});

test('a document comment stays out of an unindented root scalar without directives', () => {
  const customTags: YAML.ScalarTag[] = [{ tag: '!a', resolve: String, stringify: () => '|-\na' }];
  const doc = YAML.parseDocument('!a x\n', { customTags });
  doc.comment = ' first\n last';
  expect(YAML.parse(doc.toString({ directives: false }), { customTags })).toBe('a');
});

test.each([
  '|+\n  x # y\n\n\n',
  '|+\n  x',
  '|+\n  x\n',
  '|+\n',
  '|+',
  '|2+\n',
  '>+\n  x\n\n',
  '|\n  x',
  '|\n  x\n\n\n',
  '|+\n  x\n# z',
])('a document comment does not change a block scalar that a tag writes as %j', (text) => {
  const customTags: YAML.ScalarTag[] = [{ tag: '!a', resolve: String, stringify: () => text }];
  for (const source of [
    '!a x\n',
    'a: !a x\n',
    '- !a x\n',
    '? !a |\n  x\n: !a x\n',
    '!a x # z\n',
    'a: !a x # z\n',
    '- !a x # z\n',
  ]) {
    for (const end of ['', '...\n']) {
      const doc = YAML.parseDocument(source + end, { customTags });
      const read = (): YAML.Document => YAML.parseDocument(doc.toString(), { logLevel: 'silent' });
      const value: unknown = read().toJS();
      doc.comment = ' first\n last';
      expect(read().toJS()).toEqual(value);
      expect(read().comment).toMatch(/ first\n last$/);
    }
  }
});

test('a custom tag with the resolver of a built-in one uses its own stringifier', () => {
  const { tags } = new YAML.Schema({ schema: 'core' });
  const { resolve } = tags.find((tag) => tag.tag === 'tag:yaml.org,2002:str') as YAML.ScalarTag;
  const tag: YAML.ScalarTag = {
    tag: '!custom',
    default: true,
    test: /^yes$/,
    resolve,
    stringify: ({ value }) => JSON.stringify(value),
  };
  const doc = new YAML.Document(Object.assign(new YAML.Scalar('no'), { tag: '!custom' }), {
    customTags: [tag],
  });
  expect(doc.toString()).toBe('!custom "no"\n');
});

test('a resolver that replaces the one of a built-in tag may return strings', () => {
  const schema = new YAML.Schema({ schema: 'core' });
  const tag = schema.tags.find((tag) => tag.tag === 'tag:yaml.org,2002:bool') as YAML.ScalarTag;
  const original = { ...tag };
  tag.resolve = (source) => (source === 'true' ? 'enabled' : 'disabled');
  tag.stringify = ({ value }) => (value === 'enabled' ? 'true' : 'false');
  try {
    expect(YAML.parseDocument('!!bool true', { schema }).toString()).toBe('!!bool true\n');
  } finally {
    Object.assign(tag, original);
  }
});

test.each([
  '?\n  - option:\n # setting\n: on\n"[ { option: } ]": literal\n',
  '?\n  - option:\n # setting\n"[ { option: } ]": literal\n',
  '?\n  -\n # note\n: on\n"[  ]": literal\n',
  '? a:\n # note\n? "{ a: }"\n',
  '? { ?\n  a: b, c: d }\n: v\n"{ a: b, c: d }": literal\n',
  '? ?\n\n    foo\n  : b\n: val\n"{ foo: b }": literal\n',
  '? - x\n  # c\n  -\n: v\n"[\\n  x,\\n  # c\\n\\n]": literal\n',
  '? a:\n  - x\n  # c\n: v\n"{ a: [ x ] }": literal\n',
  '? a:\n  # c\n  b: 1\n: x\n"{\\n  a:,\\n  # c\\n  b: 1\\n}": y\n',
])('a comment in a collection key distinguishes it from a string key in %j', (source) => {
  expect(Object.keys(YAML.parse(source, { logLevel: 'silent' }) as object)).toHaveLength(2);
});

const rewrite = (source: string): string => YAML.parseAllDocuments(source).join('');

test.each(['', '...\n', '---\nd\n'])(
  'a comment after a sequence stays in it at the end of an indented map before %j',
  (end) => {
    const output = rewrite(`  k:\n  - 1\n  # c\n${end}`);
    expect(output).toBe(`k:\n  - 1\n  # c\n${end}`);
    expect(rewrite(output)).toBe(output);
  }
);

test.each(['?\n  :\n: on\n', '?\n  : # c\n: on\n', '? !!map\n  :\n: on\n'])(
  'the key of %j is a collection with an empty key',
  (source) => {
    const doc = YAML.parseDocument(source);
    expect(doc.errors).toEqual([]);
    // oxlint-disable-next-line unicorn/no-null -- the value of empty nodes
    expect(doc.toJS({ mapAsMap: true })).toEqual(new Map([[new Map([[null, null]]), 'on']]));
    expect(YAML.parseDocument(doc.toString()).toJS({ mapAsMap: true })).toEqual(doc.toJS({ mapAsMap: true }));
  }
);

test('the name of a collection key has the comments and line breaks between its items', () => {
  const value = YAML.parse('? a:\n  # c\n  b: 1\n: x\n', { logLevel: 'silent' }) as object;
  expect(Object.keys(value)).toEqual(['{\n  a:, # c\n\n  b: 1\n}']);
});

test.each(['  -\n  # c\n', '  a:\n  # c\n', '  - a:\n  # c\n', '  -\n  # c\n...\n'])(
  'the comment at the end of the indented document %j stays where it is',
  (source) => {
    const output = YAML.parseDocument(source).toString();
    expect(output).toMatch(/^(?:- )?(?:-|a:) # c\n(?:\.\.\.\n)?$/);
    expect(YAML.parseDocument(output).toString()).toBe(output);
  }
);

test.each([
  ['sequences', '- ', '\n- b\n'],
  ['explicit keys', '? ', '\n? b\n'],
  ['flow sequences', '[', '\n--- b\n'],
])('closing deeply nested %s does not exhaust the call stack', (_name, start, end) => {
  const tokens = [...new YAML.Parser().parse(`${start.repeat(50_000)}a${end}`)];
  expect(tokens.length).toBeGreaterThan(0);
});

test.each(['|', '>'])('keeps spaces beyond the explicit indentation in %s blocks', (style) => {
  const source = [
    `strip: ${style}2-\n    \n`,
    `clip: ${style}2\n    \n`,
    `keep: ${style}+2\n    \n\n`,
    `empty: ${style}2-\n  \n`,
    `multiple: ${style}2-\n    text\n   \n    \n`,
  ]
    .join('')
    .replaceAll('\n', '\r\n');
  expect(YAML.parse(source)).toEqual({
    strip: '  ',
    clip: '  \n',
    keep: '  \n\n',
    empty: '',
    multiple: '  text\n \n  ',
  });
});

test.each(['|2', '|2+', '>2', '>2+'])('%s preserves only line breaks present after padding', (header) => {
  const source = 'gap: ' + header + '\n    ';
  expect(YAML.parse(source)).toEqual({ gap: '  ' });
  expect(YAML.parse(source + '\r\n')).toEqual({ gap: '  \n' });
});
