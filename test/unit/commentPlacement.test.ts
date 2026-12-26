import { expect, test } from 'vitest';
import * as YAML from 'yaml';

test.each(['\n', '\r\n'])('inline flow comments with %j line breaks stay on their items', (eol) => {
  const source = ['[', '  a, #', '  # before b', '  b, # second', '  # before c', '  c, # last', '] # outer', ''].join(
    eol
  );
  const doc = YAML.parseDocument<YAML.YAMLSeq>(source);
  expect(doc.errors).toEqual([]);
  expect(doc.contents?.items).toMatchObject([
    { comment: ' ' },
    { commentBefore: ' before b', comment: ' second' },
    { commentBefore: ' before c', comment: ' last' },
  ]);
  expect(doc.contents?.comment).toBe(' outer');
  expect(doc.toString({ trailingComma: true })).toBe(source.replaceAll('\r\n', '\n'));
});

test.each(['{\n  a: 1, # last\n} # outer\n', '{\n  a, # last\n}\n', '[\n  a, # last\n]\n'])(
  'a trailing comma keeps the last comment inside %j',
  (source) => {
    const doc = YAML.parseDocument(source);
    expect(doc.toString({ trailingComma: true })).toBe(source);
    const written = doc.toString();
    expect(YAML.parseDocument(written).toString()).toBe(written);
    expect(YAML.parse(written)).toEqual(doc.toJS());
  }
);

test.each(['? [a, #\n b]\n: c', '{[a, #\n b]: c}'])('comments still form the same property name in %j', (source) => {
  expect(YAML.parse(source, { logLevel: 'silent' })).toEqual({ '[\n  a,\n  #\n  b\n]': 'c' });
});

test.each(['- a\n# before\n- # after\n- b\n', 'a: 1\n# before\n? # after\n:\n  b\n'])(
  'comments on both sides of an empty node in %j',
  (source) => {
    const doc = YAML.parseDocument(source, { keepSourceTokens: true });
    expect(doc.toString()).toBe(source);
    expect(doc.range?.[2]).toBe(source.length);
  }
);

test.each([
  ['{a: 1, #\n : v}', [7, 7, 10]],
  ['{a: 1, #\n ?\n : v}', [11, 11, 13]],
  ['{a: 1, # text\r\n\r\n : v}', [7, 7, 18]],
  ['{a: 1, # text\n : v}', [7, 7, 7]],
] as const)('the empty key in %j retains its source range', (source, range) => {
  const doc = YAML.parseDocument<YAML.YAMLMap<YAML.Scalar>>(source);
  expect(doc.contents?.items[1]?.key.range).toEqual(range);
});

test.each(['!!set {a: null, # last\n}', '!!set {a: , #\n b: null}'])(
  'inline comments keep %j a valid set',
  (source) => {
    const doc = YAML.parseDocument(source, { version: '1.1' });
    expect(doc.errors).toEqual([]);
    expect(doc.toJS()).toBeInstanceOf(Set);
    expect(doc.toString()).toContain('#');
  }
);

test.each([
  ['!!pairs [[a, # last\n]]', '[ a ]'],
  ['!!pairs\n- [a, #\n   b]\n', '[\n  a,\n  #\n  b\n]'],
])('a sequence promoted to a key keeps its name in %j', (source, name) => {
  expect(YAML.parse(source, { logLevel: 'silent' })).toHaveProperty(['0', name]);
});

test.each(['{a, # last\n}', '{a, #\n b}'])('simple keys allow an entry comment in %j', (source) => {
  const doc = YAML.parseDocument(source);
  for (const collectionStyle of ['flow', 'block'] as const) {
    const text = doc.toString({ simpleKeys: true, collectionStyle });
    expect(text).toContain('#');
    expect(YAML.parse(text)).toEqual(doc.toJS());
  }
});

test.each(['?', '? &empty'])('a blank line after %s stays out of the leading comment', (indicator) => {
  for (const blank of ['', '\n']) {
    const start = `a: 1\n${blank}# before\n`;
    const doc = YAML.parseDocument(`${start}${indicator}\n\n  # after\n:\n  b\n`);
    expect(doc.toString().startsWith(start)).toBe(true);
  }
});

test.each(['1', '[1]'])('a commented-out line after %j stays separate from the value comment', (value) => {
  for (const comma of ['', '  ,\n']) {
    const doc = YAML.parseDocument(`{\n  a: ${value} # one\n  # b: 2\n${comma}}\n`);
    expect(doc.contents?.comment).toBe(' b: 2');
    const text = doc.toString();
    expect(YAML.parseDocument(text).toString()).toBe(text);
  }
});

test.each(['!!set\n? a # note\n', '!!set {a # note\n}\n'])(
  'a set with simple keys can be reopened after writing %j',
  (source) => {
    const options = { version: '1.1' } as const;
    const doc = YAML.parseDocument(source, options);
    const text = doc.toString({ simpleKeys: true, collectionStyle: 'block' });
    expect(text).toContain('# note');
    expect(YAML.parse(text, options)).toEqual(new Set(['a']));
  }
);

test.each([
  ['outer:\n  ? a # a only\n  b: 3\n', 'outer'],
  ['- {a, # a only\n b: 3}\n', 0],
  ['outer: !!set {a, # a only\n b}\n', 'outer'],
  ['- !!set # tag\n  # a only\n  a: null\n  b: null\n', 0],
] as const)('deleting the first entry of %j removes its comment after reopening', (source, parent) => {
  const options = { simpleKeys: true, collectionStyle: 'block' } as const;
  const text = YAML.parseDocument(source).toString(options);
  expect(text).toContain('# a only');
  const doc = YAML.parseDocument(text);
  expect(doc.deleteIn([parent, 'a'])).toBe(true);
  expect(doc.toString(options)).not.toContain('# a only');
  if (source.includes('# tag')) expect(doc.toString(options)).toContain('# tag');
});

test.each(['1', '[1]'])('the comment on %j stays distinct from the trailing comma comment', (value) => {
  const doc = YAML.parseDocument(`{a: ${value} # first\n , # last\n}`);
  const text = doc.toString();
  const reopened = YAML.parseDocument(text);
  expect(reopened.get('a', true)).toMatchObject({ comment: ' first' });
  expect(reopened.contents?.comment).toBe(' last');
  expect(reopened.toString()).toBe(text);
});

test.each(['!!set', '&s !!set'])('blank lines around %s belong to their own side of the tag', (tag) => {
  for (const before of [' ', '\n\n  ']) {
    const doc = YAML.parseDocument(`outer:${before}${tag}\n\n  # a\n  a: null\n  b: null\n`);
    const set = doc.get('outer', true) as YAML.YAMLMap<YAML.Scalar>;
    expect(!!set.spaceBefore).toBe(before.includes('\n'));
    expect(set.items[0]?.key.spaceBefore).toBe(true);
  }
});
