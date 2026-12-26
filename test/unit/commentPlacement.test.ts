import { expect, test } from 'vitest';
import * as YAML from 'yaml';

test.each([
  ['- a\n# before\n- # after\n- b\n', [15, 15, 23], ' after'],
  ['a: 1\n# before\n? # after\n:\n  b\n', [16, 16, 24], ' after'],
  ['a: 1\n# before\n: b\n', [5, 5, 14], undefined],
] as const)('the empty node in %j retains its comments and source range', (source, range, after) => {
  const doc = YAML.parseDocument<YAML.YAMLSeq<YAML.Scalar> | YAML.YAMLMap<YAML.Scalar>>(source, {
    keepSourceTokens: true,
  });
  const item = doc.contents?.items[1];
  const node = YAML.isPair(item) ? item.key : item;
  expect(node?.range).toEqual(range);
  expect(node?.commentBefore).toBe(' before');
  expect(node?.comment).toBe(after);
  expect(doc.toString()).toBe(source);
});

test.each(['?', '? &empty'])('a blank line after %s stays out of the leading comment', (indicator) => {
  for (const blank of ['', '\n']) {
    const start = `a: 1\n${blank}# before\n`;
    const doc = YAML.parseDocument(`${start}${indicator}\n\n  # after\n:\n  b\n`);
    expect(doc.toString().startsWith(start)).toBe(true);
  }
});
