import { expect, test } from 'vitest';
import { parse, parseStringKeyedTree, parseStringKeyedTreePreservingOverflow as readCatalog } from 'yaml';

test('uses core scalar names and leaves ordinary YAML reads unchanged', () => {
  const input = '%YAML 1.1\n---\nnull: Yes\nTRUE: true\n01: [a, b]\n!!float 5: star\n!!int 0b10: two\n0b10: literal';
  expect(parseStringKeyedTree(input)).toEqual({
    null: 'Yes',
    true: true,
    1: ['a', 'b'],
    5: 'star',
    2: 'two',
    '0b10': 'literal',
  });
  expect(parse('true: Yes', { mapAsMap: true })).toEqual(new Map([[true, 'Yes']]));
});

test.each([
  '.nan: A\n.NaN: B',
  '01: A\n"1": B',
  'null: A\n"null": B',
  '? [a, b]\n: c',
  'x: !missing y',
  'x: *missing',
  'x: &cycle [*cycle]',
])('rejects ambiguous or unrepresentable input %s', (source) => {
  expect(() => parseStringKeyedTree(source)).toThrow();
});

test('uses the preceding anchor for keys and counts only the expanded subtree for each value', () => {
  const input = [
    'a: &k label',
    'msg: &m OK',
    ...Array.from({ length: 400 }, (_, i) => 'copy' + i + ': *m'),
    'dialog: &d {*k : *m}',
    'b: &k action',
    'next: {*k : *m}',
    ...Array.from({ length: 400 }, (_, i) => 'page' + i + ': *d'),
  ].join('\n');
  expect(parseStringKeyedTree(input)).toMatchObject({ page399: { label: 'OK' }, next: { action: 'OK' } });
});

test('counts each expanded value against the larger of the two node limits', () => {
  // One root plus 123 rows of 813 nodes each reaches exactly 100,000.
  const rows = '- &row [' + Array.from({ length: 812 }, () => 'x').join(',') + ']\n' + '- *row\n'.repeat(122);
  expect(parseStringKeyedTree(rows)).toHaveLength(123);
  const over = rows + '- x\n';
  expect(() => parseStringKeyedTree(over)).toThrow(expect.objectContaining({ code: 'RESOURCE_EXHAUSTION' }));
  expect(parseStringKeyedTree(over + '#'.repeat(6300))).toHaveLength(124);
});

test('keeps overflowing names distinct from YAML infinities and checks duplicates after resolving aliases', () => {
  expect(parseStringKeyedTree('12e345: !!float 12e345')).toEqual({ Infinity });
  expect(readCatalog('id: &id 12e345\ncolors: {*id : lime, .inf: white, 9e0420: blue}')).toEqual({
    id: '12e345',
    colors: { '12e345': 'lime', Infinity: 'white', '9e0420': 'blue' },
  });
  expect(() => readCatalog('id: &id 12e345\ncolors: {"12e345": X, *id : Y}')).toThrow(
    expect.objectContaining({ code: 'DUPLICATE_KEY' })
  );
  expect(() => readCatalog('!!float 12e345: X')).toThrow(/out of range/);
});

test('catalogs can reuse a name ending in a colon without masking errors or unrelated warnings', () => {
  const source = 'label: &Menu: "Menu:"\nsettings: *Menu:';
  expect(readCatalog(source)).toEqual({ label: 'Menu:', settings: 'Menu:' });
  expect(() => parseStringKeyedTree(source)).toThrow(/ambiguous/);
  expect(() => readCatalog('settings: *Menu:')).toThrow(/Unresolved alias/);
  expect(() => readCatalog(source + '\nnext: !unknown value')).toThrow(/Unresolved tag/iu);
  expect(() => readCatalog('label: &Menu: "Menu:"\n  *Menu: value')).toThrow();
});
